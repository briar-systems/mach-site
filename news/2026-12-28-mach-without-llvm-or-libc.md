---
title: Why Mach builds without LLVM or libc
date: 2026-12-28
summary: We once had to teach the compiler not to call strlen. What went into building a toolchain in Mach, from the optimizer to the code that calls main.
kind: article
tags: compiler, LLVM, libc, standard library
---

In October of 2025 we had to ask LLVM to stop calling `strlen`.

Here's the problem, written in today's Mach:

```mach
fun length(s: *u8) i64 {
    var n: i64 = 0;
    for (s[n] != 0) {
        n = n + 1;
    }
    ret n;
}
```

If you've written much C, you probably recognized `strlen` a few lines before you got to the end of the function. As it happens, LLVM can recognize it too.

Chances are somebody has gone to a great deal of trouble to write a fast implementation of `strlen` for your processor. Replacing a loop that counts bytes up to the first zero with a call to that function is a fairly sensible optimization.

There's a small problem with doing that in a Mach program. Where do we get `strlen`? It usually comes from libc, the C standard library, and even the early versions of Mach could produce Linux executables that didn't link against it.

## We did use LLVM

The bootstrap compiler was written in C and used LLVM to optimize Mach programs and generate machine code. We [added an attribute](https://github.com/briar-systems/mach/commit/579c6a3b2ebe6a22037380e5b634449aad1fb224) to tell LLVM not to substitute library calls for code we'd written ourselves. The following day we [fixed the other places](https://github.com/briar-systems/mach/commit/b0d1da69356f08c8690c75274b4915a66830c430) where the compiler could declare a function without passing that instruction along.

What's interesting about that fix is the order in which we made two decisions about Mach. We'd already decided to do without libc in the programs we were building, and we were still using LLVM to build them.

We could have carried on that way. LLVM supports freestanding environments, and plenty of people use it to build kernels. We could also have written our own code generator and linked every executable it produced against libc.

## Why write a compiler backend?

One of the attractions of LLVM is how much time it lets you spend working on the language itself. Once you've taught your compiler to express a program in LLVM's intermediate language, you can hand off an extraordinary amount of work. You can get as far as running your first program on an Arm processor without ever having to learn how to encode an Arm instruction.

We could have rewritten the rest of the compiler in Mach, linked LLVM into it and shipped a single executable. We could even have used that compiler to build itself. What would we have missed?

Suppose you're working on a game and you've found a function that gets quite a bit slower when you change the order of two arguments. In the assembly you can see the compiler saving a value to the stack and loading it back into a register a few instructions later. There's a perfectly good register sitting idle the whole time. You want to find out why.

If the problem turns out to be in the register allocator, that's about where you'd leave Mach. To try out a different way of assigning registers you'd be working on LLVM, in C++, with a second set of build tools.

How do we know whether Mach is a good language for writing a register allocator? We could write a few small ones as experiments. We learn considerably more from having to live with the one we use to compile Mach itself.

In November of 2025 we [removed LLVM from the bootstrap compiler](https://github.com/briar-systems/mach/commit/34a546e4eaab77eaa7a94b6138096e6b6b41a937). We still needed some help getting from an object file to an executable. In January of 2026 the compiler written in Mach still used libc's `system` to run `cc` for the final link. That went away when [Mach learned to write a Linux executable](https://github.com/briar-systems/mach/commit/eae73c119ac09c79959c7b08608bb15e1ee68764) itself.

Today you can follow that value through the register allocator in [mirl](https://github.com/briar-systems/mirl) and look up the encoding of the instructions that move it in [masc](https://github.com/briar-systems/masc). Our linker, [mink](https://github.com/briar-systems/mink), puts the executable together. All three are Mach libraries. Run `mach dep pull .` in a checkout of the compiler and you'll find their source in `dep/`. You can edit the register allocator and rebuild the compiler with the same tools you used to build your game.

That arrangement has a bearing on the language we can offer, too. Consider a function we've asked Mach to check for constant-time execution. An optimization that replaces a calculation with a conditional branch can give the right answer every time and still leak a secret. We can carry the information about what's secret through optimization and register allocation and check the encoded instructions against it. The people maintaining that check are also the people changing the way we generate those instructions.

## A surprising amount of work for an assignment

It's easy to underestimate how much of a standard library a compiler can end up needing on behalf of a program that never imports one. Consider this function:

```mach
fun copy_page(dst: *[4096]u8, src: *[4096]u8) {
    @dst = @src;
}
```

A Mach array is a value. Assigning one array to another copies its contents, in this case 4,096 bytes. How much code should the compiler generate for that assignment?

We could have it move 16 bytes at a time on an x86-64 machine. Writing out all 256 loads and 256 stores would make for a fairly large function. We could put a few of them in a loop, or use the processor's `rep movsb` instruction to do the copy for us. We also have to consider what happens if the two arrays overlap. If the destination starts a few bytes into the source, a loop copying from the beginning can overwrite the very next bytes it's about to read.

On a machine with a C library we could hand the whole problem off to `memmove`.

Here's what Mach produced for the body of `copy_page` in an optimized build for x86-64 Linux:

```asm
mov edx, 4096
jmp __mirl_shared_copy64
```

The two addresses are already in the right registers. We supply the length and jump to a copy routine. Haven't we just done precisely what we asked LLVM to stop doing?

Scroll down a little further in the assembly and you'll find the implementation of `__mirl_shared_copy64` in the very same file.

The backend generates the routine for the target you're building for. The linker can keep one copy when several modules need it. You can use the array assignment in a project that doesn't even have a dependency on the Mach standard library.

Imagine increasing the size of a buffer by a few bytes and finding out at link time that your firmware now needs a C library. You'd have to know how big a copy the optimizer was willing to write out in full just to work out what libraries your program depended on.

## Who calls main?

Most of us do want quite a bit of help from a library when we write a program. Here's one that counts its command line arguments. Run it as `./count one two three` and the shell gets an exit status of `3`.

```mach
use std.runtime;

#[symbol("main")]
fun count_arguments(argc: i64, argv: **u8) i64 {
    ret argc - 1;
}
```

Try taking out the `use` statement and building it for Linux. The linker complains that it can't find `_start`. Put it back and the program works, despite the fact that the body of `count_arguments` never refers to `runtime` at all.

The dependency runs in a slightly unusual direction. We import `std.runtime` because it contains code that calls *us*.

On x86-64 Linux, the kernel puts the argument count on the stack, followed by the addresses of the arguments. By the time `count_arguments` starts running, the count is in a register, the address of the first pointer is in another register and there's a return address on the stack. Where are we returning to?

Open [the implementation of `_start`](https://github.com/briar-systems/mach-std/blob/v11.17.0/src/runtime/linux/x86_64.mach) in `dep/std/src/runtime/linux/x86_64.mach` and you'll find these three instructions near the end:

```asm
call main
mov rdi, rax
call _rt_exit
```

We return to the `mov`. The result of our subtraction is in `rax`. Moving it into `rdi` makes it the first argument to `_rt_exit`, which takes care of shutting down the process.

Notice who cares about the name `main`. Linux needs an entry address, which the linker gets from `_start`. Our function is called `count_arguments`. It's the code in the standard library that needs a symbol called `main`, and `#[symbol("main")]` is how we supply it.

A Windows build of the same program brings in startup code that has to make an argument list out of a single command line. On a microcontroller we're likely to be more interested in setting up a stack and getting the initial contents of our variables out of flash and into RAM. The standard library supplies startup code for freestanding targets too. If you're writing a bootloader with requirements of your own, you can leave out that `use` statement and supply the entry point yourself.

## Why go without libc on Linux?

There's an obvious reason to do without libc on a machine that doesn't have one. On Linux, where we can generally count on finding one, it's worth asking why we bother.

Consider what it takes to ship a program to somebody running a different distribution. If we link dynamically against glibc, the GNU C library, we can quite easily end up requiring a newer version than they have installed. We could link a C library into the executable instead. Now we need a suitable build of that library for each machine we want to target.

Linux gives us another option. Its system call interface is stable enough that we can write the operating system support in the Mach standard library directly against it. A single checkout of the library contains the source we need for all the Linux targets it supports.

There's a cost to knowing that much about Linux.

We once tried to build the Mach compiler with itself on 64-bit RISC-V Linux and found that the compiler couldn't list the files in its own source tree.

When the standard library opens a directory it passes a flag called `O_DIRECTORY` to ask Linux to reject anything that isn't a directory. On RISC-V the number we'd assigned to that flag meant `O_DIRECT`, a request for direct I/O. Linux quite reasonably refused to open a directory that way.

The fix seemed straightforward. Linux publishes a generic header with the values of both flags. We [changed the value](https://github.com/briar-systems/mach-std/commit/f4c36af4c3df17ff2d15971b7deb6f2a1f1c0b2a) to agree with the header and promptly broke directory listings on 64-bit Arm.

Arm has [the two values the other way around](https://github.com/briar-systems/mach-std/commit/b8d6ae47d712456bef8f238e1d2690373b7bcfc2).

A C programmer including the right headers for each machine could have written `O_DIRECTORY` both times and gone on with their day. A Mach programmer using the filesystem module can do much the same. We're the ones who now have to read the architecture-specific headers.

## What we get in return

Take the little argument counter and build it on an x86-64 Linux machine for a RISC-V Linux board. With the target in `mach.toml` and the standard library in `dep/std`, the command is `mach build . -t linux-riscv64`.

You don't need a copy of the board's filesystem on your workstation, a cross build of its C library or a RISC-V installation of the GNU tools. The very same `mach` executable you used for the workstation build knows how to generate RISC-V instructions and put together an executable the board can load.

If your program [calls into a C library](/docs/ext-fun.html), you'll still need to provide that library for the target. We use system DLLs on Windows and libSystem on macOS. On Linux, a program built entirely in Mach can go straight to the kernel. The compiler itself is one such program.

That makes for a rather nice round trip. You can build Mach for the board on your workstation, copy the executable and the source tree over to the board and use them to build Mach for your workstation.

One of the first things we do with a new Mach compiler is [build Mach again](https://github.com/briar-systems/mach/blob/v8.26.0/CONTRIBUTING.md#fixpoint). We expect two successive release builds to produce identical executables, right down to the last byte.

Consider how much of our own work we put to use in that second build. The compiler has to find its source files using our idea of how to open a directory. It copies its arrays with the very code it generates for yours. Somewhere in the middle of all that, the register allocator has to assign registers to itself. That's a much more interesting test of a systems programming language than anything we could have contrived for it.
