---
title: Why Mach has constant-time types
date: 2026-12-28
summary: Two calls to a constant-time comparison can leak information even when both calls work exactly as intended. Here's what Mach checks in the code that calls them.
kind: article
tags: constant time, security, language design
---

A web service adds a grace period for customers who need to replace an authentication token. The change takes one line of code, uses the same constant-time comparison the service has always used and introduces a timing leak.

The interesting part of that change is where it happens. Nobody touches the cryptography library. The new code lives in the part of the application that decides whether to accept a request.

We could write every sensitive routine in [mach-crypto](https://github.com/briar-systems/mach-crypto) by hand in assembly and still have exactly this problem. A library can control how it computes a result. Only the caller knows whether it's safe to reveal that result.

Mach lets a function return a value that's still secret. The compiler then checks what the caller does with it, even if the two pieces of code were written years apart.

## How long does it take to compare two strings?

An ordinary string comparison can stop at the first difference. Once two bytes disagree, there's no point in reading the rest of either string to find out whether they're equal. Keeping one of those strings secret makes the problem harder than it might seem.

Suppose a web service authenticates each request with a 32-byte token. The response should tell the client whether the token is valid, but it shouldn't reveal how many bytes match. If the service stops comparing the tokens at the first difference, the time it takes to respond can give that information away.

This is where the term *constant time* gets a little confusing. Nobody expects two requests to take exactly the same amount of time to cross the internet. Since the length of the token is public, there's no harm in taking twice as long to compare 64 bytes as it takes to compare 32. What matters is that changing the *contents* of the token doesn't change which branches the comparison takes, which memory locations it accesses or how long the processor takes to execute an instruction on the data.

Go has a nice, small [implementation of this comparison](https://github.com/golang/go/blob/go1.25.0/src/crypto/internal/fips140/subtle/constant_time.go#L12-L30). It checks that the lengths agree, XORs each pair of bytes and ORs the differences together. If the result is zero, the strings are equal. Even if the very first pair differs, the loop still reads the last pair.

This is an excellent job for a library function. Let's give our service a routine called `matches`, written in assembly, that makes the same comparison in constant time.

## A feature request

Now a customer asks for a way to rotate tokens without taking an application offline. The service needs to accept both tokens for a few hours, giving the customer time to deploy the new one before the old one expires.

The change looks straightforward:

```text
matches(given, current) || matches(given, previous)
```

The service accepts both tokens, but `||` short-circuits. A match on the current token takes just one call to the assembly routine, whereas a match on the previous token takes two. The response is the same in both cases, but the time it takes to produce that response can reveal *which* token matches.

We could add a function to the library that compares a token against a list of valid tokens. That's a perfectly reasonable thing to do, but consider how we got here. The developer implementing token rotation already knows to use a constant-time comparison. What tells them that putting an OR between two calls to it is a problem?

As long as `matches` returns an ordinary boolean, nothing does. The compiler treats that answer exactly like the one that tells us whether a window is open. The distinction that matters to the service is missing: *whether the current token matches* is secret, but *whether the request is authorized* is public.

## What does a secret look like?

In Mach, `^u8` is a byte whose value is secret. It takes up the same amount of space as a `u8`, and we can do most of the same things with it. If we add two secret bytes, the sum is secret. If we compare them, the result of the comparison is secret. We can pass that result to another function, store it in a record or use it to compute something else without making it public.

The same rules apply to code that has nothing to do with cryptography. Take a generic function that uses an `if` to find the larger of two numbers. The function works just fine with `u32` arguments, but with `^u32` arguments Mach reports an error at the `if` because the condition is secret. The author of the function doesn't need to know anything about secret types for that check to work.

In the case of `matches`, it's the *result* of the comparison that we want to keep secret. Here's how we can write the token rotation example using the [comparison in Mach's standard library](https://github.com/briar-systems/mach-std/blob/v11.17.0/src/crypto/ct.mach#L269-L287):

```mach
use std.crypto.ct;
use std.types.bool.bool;

def Token: [32]^u8;

#[constant_time("soft")]
fun matches(a: *Token, b: *Token) ^u8 {
    ret ct.eq_bytes(?a[0][0], ?b[0][0], 32);
}

#[constant_time("soft")]
pub fun accepts(given: *Token, current: *Token, previous: *Token) bool {
    val now: ^u8 = matches(given, current);
    val old: ^u8 = matches(given, previous);
    ret (now | old):>u8 == 1;
}
```

A `Token` is an array of 32 secret bytes. We can use an ordinary pointer to it because only the contents of the token are secret, not its address.

`ct.eq_bytes` takes the address of the first byte of each token and the number of bytes to compare. It returns a secret one for a match and a secret zero otherwise, so we can combine the answers with a bitwise OR. `accepts` always performs both comparisons, and `now | old` is one if either token matches.

The interesting bit of syntax here is `:>u8`, which is called a *declassification*. By making the combined answer public at this point, we can return an ordinary boolean that the caller can branch on.

What happens if we go back to the short-circuiting OR? Even with an explicit comparison on each side, `now == 1 || old == 1` doesn't compile. The decision to evaluate `old == 1` depends on the value of `now`, which is secret. Mach catches the mistake right here in the application without knowing anything about tokens, web services or even what `matches` does.

The compiler can't tell us whether `:>` is in the right place, of course. If we declassify both answers individually, we're right back where we started. We still have to decide what the client is entitled to know, but `mach check . --declassified` can show us every place we make that decision.

Sometimes the answer to a single comparison *is* the answer the caller needs. Take a look at how [mach-tls verifies a TLS Finished message](https://github.com/briar-systems/mach-tls/blob/v0.21.5/src/tls13/key_schedule.mach#L554-L566). The value it expects stays secret, and [the comparison](https://github.com/briar-systems/mach-tls/blob/v0.21.5/src/peer_mac.mach#L21-L30) uses `same:>u8` just before the code decides whether the handshake can proceed. [Go's TLS client](https://github.com/golang/go/blob/go1.25.0/src/crypto/tls/handshake_client_tls13.go#L724-L728) makes the same decision with `hmac.Equal`. A comparison routine has no way of knowing whether its caller is verifying a handshake or rotating a token.

## Why involve the code generator?

A library can express much of this distinction. Rust's [subtle](https://github.com/dalek-cryptography/subtle/blob/2.6.1/src/lib.rs) library provides a type called `Choice` that lets callers combine the results of several comparisons before converting the answer to a boolean. It's worth looking at the trouble the authors take to keep the compiler from figuring out that a `Choice` holds a boolean.

The same concern shows up in [libsodium's implementation of `sodium_memcmp`](https://github.com/jedisct1/libsodium/blob/1.0.20-RELEASE/src/libsodium/sodium/utils.c#L183-L205) in C. On platforms with weak symbol support, the code calls a dummy function to discourage the optimizer from turning the comparison into a call to `memcmp` at link time.

There's an odd division of labor here. When we work on the compiler, we go to great lengths to teach it to recognize common patterns in the code people write. When we work on the standard library, we have to figure out how to hide those same patterns from it.

Consider those last 31 reads when the first byte of a token doesn't match. An optimizer can eliminate every one of them without changing the answer for any possible input. The programmer went to some trouble to make sure those reads happen, but the answer alone gives the optimizer no reason to keep them.

Assembly gives the library author control over the instructions at the cost of doing the work again for each architecture. It still leaves the developer of our web service with a short-circuiting OR in the application.

There's useful work for the optimizer to do here, too. Comparing sixteen bytes at a time instead of one can speed up the loop without revealing anything about the token. Stopping at the first mismatch can save work too, but it gives away precisely the information the loop is supposed to protect. Mach lets the optimizer work on the loop and checks the code it produces.

That's the reason for `#[constant_time("soft")]` on `matches` and `accepts`. While the type rules apply everywhere in Mach, the attribute asks Mach to check the machine code too. Mach examines the encoded instructions after optimization and register allocation, when it can see what determines the outcome of a jump, what goes into an address calculation and which instructions operate on secret data. That includes instructions we write ourselves in inline assembly.

Those checks run every time Mach compiles the function. Suppose a new version of the compiler turns a comparison into a sequence of instructions that branches on a secret. A review of the library's source would turn up nothing because the source hasn't changed. The machine code has, and Mach rejects it.

There's a limit to what a compiler can promise on behalf of a processor. On Arm, for instance, some instruction timing guarantees depend on a hardware feature called Data Independent Timing. The `"soft"` setting enables it where available and lets the code run on machines without it. If the application requires the hardware guarantee, `"hard"` tells Mach to reject targets that can't provide it. Mach's constant-time support is still experimental. The [guide to constant-time code](/docs/secrecy.html) covers what Mach checks today on Linux x86-64 and AArch64 and what remains outside those checks.

## What happens after the return?

[The HMAC implementation in mach-crypto](https://github.com/briar-systems/mach-crypto/blob/v0.31.5/src/hmac.mach#L95-L116) makes good use of that distinction between computing a value and revealing it. An application can send an authentication tag along with a message or keep the result secret for use in another calculation. Both operations use the same implementation. `sha256_secret` returns a secret result, and the public version calls `sha256_secret` and explicitly declassifies that result.

The library authors are free to rewrite that calculation in assembly. The caller still gets to decide when to make the result public, and Mach still checks the code leading up to that decision.

The service needs to answer one question: is this request authorized? Neither call to `matches` can answer it alone, so both results have to stay secret until the service combines them. Mach carries that requirement out of the library and into the application, right up to the `||` that would have given one of those results away.
