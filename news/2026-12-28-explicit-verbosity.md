---
title: Explicit Verbosity
date: 2026-12-28
summary: Why Mach asks you to write a little more code so you can keep less of the program in your head.
kind: article
tags: language design, types, code review
---

One of the harder things to do when designing a programming language is to leave a convenience out of it. There's usually a good example of a program that would be easier to read if the language had that feature. Quite often it's the program you're in the middle of writing.

As an author, you get to use a feature when it suits you. As a reader, you have to understand it whenever it suits somebody else. Even on a project of your own, the list of things you've found convenient over the years can get pretty long.

Mach is a fairly verbose language, in part because it gives us so few ways to say things. We often put several ordinary statements together where another language gives the combination a spelling of its own. We also write down quite a bit of information the compiler could work out for itself.

Both choices come from much the same idea about simplicity. How much of a program do you have to keep in your head to understand the part in front of you?

## The cost of leaving things out

By the time you sit down to write a function, you generally know a fair bit about the code on either side of it. You know where the arguments come from, what the caller wants back and which library functions do most of the work. Having to state the type of a value can feel particularly redundant when you wrote the function that returns it ten minutes ago.

Six months later you might come across the same function in a code review, with very little of that information at hand. How much of it do you need to go and get before you can follow the change?

A good editor makes the trip to a definition and back almost instantaneous. The expensive part is remembering what you were trying to establish about the first function while you read the second, particularly if something in the second sends you off to read a third.

Take a line as simple as this one:

```mach
val remaining: u32 = capacity - used;
```

Can `used` ever exceed `capacity`? We may have to read every function that updates either value to answer that question. Some of the complexity of the problem is irreducible. Whether the subtraction is signed or unsigned is a different matter. In Mach we can settle that one from the declaration of `remaining` alone.

## Composition and compaction

How much is left to learn about loops once you know how to read an `if` in Mach?

```mach
var i: u32 = 0;
for (i < count) {
    if (enabled(i)) { run(i); }
    i = i + 1;
}
```

The two conditions work exactly alike. `if` tests its condition to decide whether to enter the block. `for` does the same thing, then repeats the test each time we reach the end of the block.

The interesting thing about `i` is how little it has to do with `for`. We declare it before we need it, test it at the top of the loop and advance it after we've finished with the current entry. Each operation appears where it takes effect.

Here's the same loop in C:

```c
for (uint32_t i = 0; i < count; ++i) {
    if (enabled(i)) { run(i); }
}
```

C compacts three operations into the head of the loop. One runs once, one runs before the body and one runs after it. To read the first line we have to know what each position means. That arrangement even has a bearing on how we read the body. A `continue` in a C `for` takes us to the third expression, whereas a `continue` in a `while` takes us to the condition.

In Mach, `cnt` takes us back to the condition. We can tell which statements it skips by looking at what's left in the block.

This is why Mach has a conditional loop and leaves out both the three-part `for` and the range-based loop. Counting is something we can already express. The one thing we need from the language here is repetition. By composing the two, we get a counting loop without adding a counting loop to the language.

## What can we tell from the function alone?

The other common source of verbosity in Mach is the absence of type inference. To see what difference that makes to a reader, consider this small Rust function:

```rust
fn pixel_count(image: u32) -> u64 {
    let width = image_width(image);
    let height = image_height(image);
    u64::from(width) * u64::from(height)
}
```

Here's the equivalent in Mach:

```mach
fun pixel_count(image: u32) u64 {
    val width: u32 = image_width(image);
    val height: u32 = image_height(image);
    ret width::u64 * height::u64;
}
```

Both functions tell us what a caller has to supply and what it gets back. Both tell us that the multiplication takes place in `u64`. What do `image_width` and `image_height` return? Do they even return the same type?

The Rust function is perfectly intelligible without that information. If all you want to know is how the pixel count is calculated, there's a good argument for leaving it out. Suppose, though, that you want to know whether the interface can accommodate an image 70,000 pixels wide. A `u16` and a `u32` both convert to a `u64`, but only one of them can hold 70,000.

In the Mach function we can account for every integer that crosses the boundary in either direction. We receive a `u32`, pass it to each function and get a `u32` back from each. Mach has no implicit integer conversions, so the type on the left of each declaration tells us the type returned by the call on the right. We can see precisely where the arithmetic widens to 64 bits.

We still need to know something about the image format to say how large an image can actually be. We can settle the question of what the interface can *represent* without leaving the function.

Rust lets us write those types out too. The significant difference is who gets to decide whether they're there. The author knows which details matter to the task at hand. It's considerably harder to anticipate which details will matter to the next person who opens the file.

## Reading in both directions

Generics make the distinction between reading a function and reading a call particularly interesting. Take this pair of Rust functions:

```rust
fn in_range<T: Ord>(value: T, low: T, high: T) -> bool {
    low <= value && value < high
}

fn is_success(code: u16) -> bool {
    in_range(code, 200, 300)
}
```

With both functions in front of us, we can follow the type of `code` through the call. The first argument gives us `u16` for `T`. The other two parameters have that same type, so the compiler treats `200` and `300` as unsigned 16-bit integers too.

Here's the same pair in Mach:

```mach
fun in_range[T](value: T, low: T, high: T) u1 {
    ret low <= value && value < high;
}

fun is_success(code: u16) u1 {
    ret in_range[u16](code, 200, 300);
}
```

Now cover up the first function in each pair. How would you know from the Rust call that `in_range` is generic at all? It could just as easily be a function written specifically for status codes.

There's a useful symmetry between `in_range[T]` and `in_range[u16]`. Reading the definition, we see precisely what varies from one call to the next. The three arguments share a type chosen by the caller. The result is always a `u1`. Reading the call, we see the choice itself, in the same position and in the same brackets as the parameter it supplies.

Rust lets us spell out the choice too, as `in_range::<u16>(code, 200, 300)`. In fact, Rust is more explicit at the other end of the call. The `Ord` bound requires a total ordering. Mach checks whether the comparisons are valid for each type we supply. Where Mach insists on being explicit is at the call site, even when the compiler could work out the type from a single argument.

The same principle applies at a much smaller scale. A [local declaration](/docs/values.html), a function parameter and a field in a record all put the type to the right of the name. Once your eye gets accustomed to finding it there, you can pick it out almost without reading the surrounding expression. Much of the ease of reading familiar code comes from knowing what you can safely skim.

It's reasonable to ask how much of this an editor could do for us. A type hint can look almost indistinguishable from a type written into the source. The difference becomes apparent when the author of a library changes the integer type a function returns. An inferred local can change type along with it. The editor displays the new type quite correctly, assuming anyone opens the file to look.

An explicit declaration lets the caller make an independent statement about what it expects back. Most of the time the two statements agree, which makes one of them look redundant. The day they disagree is a good day to have both.

## Reading a few lines at a time

Consider how often you read code a line at a time in the results of a text search. You scan a page of calls to a function, pick out the two or three that look relevant and open those files. Being able to recognize a particular use of a generic function from the call alone can save a great deal of reading.

An AI coding assistant often gets its first look at a program in exactly this form. Every definition it pulls in to reconstruct the types in a function body takes up space in its context. The more it can establish from the body alone, the more room it has for the tests, the caller that exercises an unusual case or the discussion that explains why the function exists.

Now suppose the assistant is writing a patch to let a program handle larger messages. Among the changes is a single line in the code that saves messages to a file:

```diff
- write_le[u16](file, length);
+ write_le[u32](file, length);
```

Knowing that `write_le` writes an integer at its full width, we can see that the length now occupies four bytes instead of two. Can older versions of the program still read these files? The reviewer has a reason to ask that question even if the assistant's description of the change says nothing about files.

## Where verbosity gets in the way

There's a limit to how much information we can usefully put in front of a reader. A long type with several type arguments can push the interesting part of an expression off the screen. If spelling out the type of an intermediate result is so cumbersome that people routinely nest three calls instead of giving that result a name, the verbosity has made the program harder to understand.

It's tempting to allow inference in just the cases where the type is obvious. One of the difficulties with that rule is how much the word *obvious* depends on what you've just been reading. The author who wrote the other half of the program ten minutes ago and the reader who arrived by way of a search result are equally good judges of what's obvious to them. They're unlikely to agree.

A useful measure of simplicity is how much we're free to forget while we work on one part of a program. We go to considerable lengths to design functions that people can use without reading the implementation. It seems reasonable to take the same care over the language we use to put those functions together. If a few more words let the next person read a function without having to read half a dozen others, they're worth writing.
