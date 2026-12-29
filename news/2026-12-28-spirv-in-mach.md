---
title: Writing shaders in Mach
summary: Mach compiles directly to SPIR-V. What does that buy us when we're building a game, and how much of the game's code can we take with us to the GPU?
date: 2026-12-28
kind: article
tags: SPIR-V, Vulkan, shaders, game development
---

One of the more entertaining ways to troubleshoot a shader is to delete the contents of the file, rebuild your game and watch it render exactly the way it did before.

At least now you know what's wrong. Your game is still loading yesterday's shader, and you've spent the last hour editing a file that has absolutely no bearing on what you see on screen.

The usual remedy is to teach your build system how to run a shader compiler, which files depend on one another and where to put the result so the game can find it. If you use a game engine, there's a good chance somebody has already done all of that for you.

We happen to be writing both a [game engine](https://github.com/briar-systems/boom) and the compiler we use to build it. When we started looking at shader support for Mach, we wanted to know how much of that work the compiler could do for us.

## Why SPIR-V?

Even drawing a textured triangle involves writing code for two very different processors. The program on the CPU gets the vertices and texture into memory, sets up the graphics pipeline and asks for the triangle to be drawn. The shaders on the GPU work out where each vertex goes and what color each fragment should be.

It's common to write those parts of the same application in different languages. A game might have a renderer written in C++ and shaders written in GLSL, for example.

As it happens, Vulkan doesn't care what language a shader starts out in. It accepts a binary program in an intermediate language called SPIR-V, which the driver compiles for the GPU at hand. As far as Vulkan is concerned, we're welcome to produce the SPIR-V ourselves.

Mach could already build a project for several different architectures when we started work on the SPIR-V backend. We wanted to be able to add the GPU as another target in that same project. Today the compiler that builds the game also builds its shaders, and it can compile some of the game's code for *both* processors. This is one of the *most* useful elements of having a canonical SPIR-V backend.

## Moving a little bit of a game onto the GPU

Suppose we're building a tile-based game. The world is large enough that we divide the terrain into chunks, each with its own set of vertices. As the camera moves around the map, we only want to draw the chunks in view.

Vulkan has a very convenient feature here called [indirect drawing](https://docs.vulkan.org/refpages/latest/refpages/source/vkCmdDrawIndirect.html). Instead of supplying the arguments to each draw call ourselves, we can tell Vulkan where to find them in a buffer. If a compute shader fills in that buffer, we can draw the world without ever sending a list of visible chunks back to the CPU.

Each chunk gets a slot in the buffer. We want Vulkan to draw one instance of a visible chunk and zero instances of a hidden one. Here's the part of the game that makes that decision, in a file called `src/map.mach`:

```mach
pub fun command(c: Chunk, v: View) Draw {
    val visible: u1 = c.x >= v.left && c.x < v.right &&
                      c.y >= v.top && c.y < v.bottom;
    ret Draw{
        vertexCount: c.vertices,
        instanceCount: visible::u32,
        firstVertex: c.first,
        firstInstance: 0
    };
}
```

Nothing in this function suggests where it runs. We could call it in a loop on the CPU and use the results to fill the buffer ourselves. In fact, with a rectangular view over a regular grid, we could work out which rows and columns to draw directly. Keeping the calculation simple lets us concentrate on what it takes to move it to the GPU.

Here are the other declarations in `map.mach`. `Chunk` tells us where the chunk is on the map and which vertices belong to it. `View` gives us the camera bounds in chunk coordinates and the number of chunks in the world. The layout of `Draw` comes from Vulkan's [VkDrawIndirectCommand](https://docs.vulkan.org/refpages/latest/refpages/source/VkDrawIndirectCommand.html).

```mach
pub val LANES: u32 = 64;

pub rec Chunk {
    x: i32;
    y: i32;
    first: u32;
    vertices: u32;
}

pub rec View {
    left: i32;
    top: i32;
    right: i32;
    bottom: i32;
    count: u32;
}

pub rec Draw {
    vertexCount: u32;
    instanceCount: u32;
    firstVertex: u32;
    firstInstance: u32;
}
```

Each chunk has its own slot in the buffer, so we can process the chunks in any order. That's ideal for a compute shader because thousands of invocations can work on different chunks without waiting for one another.

Let's call the project `terrain`. Here's the entire shader in `src/cull.mach`:

```mach
use terrain.map;

rec Chunks { items: []map.Chunk; }
rec Draws  { items: []map.Draw; }

#[gpu.storage(0, 0, "readonly")]
var chunks: Chunks;
#[gpu.storage(0, 1, "writeonly")]
var draws: Draws;
#[gpu.push]
var view: map.View;
#[gpu.builtin("global_invocation")]
var id: u32x3;

#[gpu.stage("compute")]
#[gpu.workgroup(map.LANES, 1, 1)]
fun cull() {
    val i: u32 = id[0];
    if (i >= view.count) { ret; }
    draws.items[i] = map.command(chunks.items[i], view);
}
```

Most of the shader describes how data gets in and out. The renderer supplies two buffers, one full of chunks and one with room for the draw commands. It passes the view along with the dispatch in a small block of data that Vulkan calls *push constants*. Each invocation gets an ID from Vulkan and uses it to pick a chunk.

The line that lets us share the visibility calculation with the rest of the game is easy to overlook:

```mach
use terrain.map;
```

That's the same import we use in the map editor. We don't need to generate a shader version of `Chunk`, translate `command` into another language or tell a separate project where to find either one. If we decide to change how we represent a chunk, we have one definition to edit.

## Building the game

Running `mach init terrain` gives us a `mach.toml` with targets for several operating systems and processors. We can add a target for Vulkan and tell Mach which shader to build for it:

```toml
[target.gpu]
arch = "spirv"
sys = "vulkan"
abi = "shader"
env = "vulkan1.2"

[artifact.cull]
kind = "module"
entry = "cull.mach"
out = "{project.work}/cull{artifact.suffix}"
targets = ["gpu"]
```

Adding a target has a slightly amusing consequence. The executable that `mach init` sets up for us builds for `"*"`, which now includes the graphics card. To avoid compiling the entire game for the GPU, let's restrict the executable to Linux on x86-64 for now. We replace the `targets` line in `[artifact.terrain]` with these two lines:

```toml
targets = ["linux-x86_64"]
need = ["artifact.cull"]
```

That last line takes care of yesterday's shader. When we run `mach build . -t linux-x86_64`, Mach builds `cull` for the GPU before it builds the game. A change to `map.mach` affects both builds, even if we never touch `main.mach` or `cull.mach`.

While we're working on a level, we might want to try out a change to the shader without restarting the editor. We can leave the compiled shader on disk and rebuild just that file with `mach build . -t gpu`. We still have to teach the editor to pick up the new `.spv` and reload the pipeline, but we don't need a separate build script.

When we're ready to send somebody a copy of the game, we can embed the shader in the executable by adding this declaration to the renderer:

```mach
#[align(4)]
#[embed("{artifact.cull.out}")]
val CULL: [_]u8;
```

The compiled shader becomes an array of bytes aligned so Vulkan can read it as 32-bit words. We can pass it straight to `vkCreateShaderModule` using [Mach's Vulkan bindings](https://github.com/briar-systems/mach-vk). There's no separate file to install, and the game can find its shader regardless of where we launch it from.

This is especially convenient when the renderer is itself a library. In boom, the [library depends on its shaders](https://github.com/briar-systems/boom/blob/v0.59.0/mach.toml#L51-L109) and [embeds them](https://github.com/briar-systems/boom/blob/v0.59.0/src/graphics/spirv.mach#L48-L76) in much the same way. A game that depends on boom builds those shaders as part of building the library. The game developer doesn't have to know what we call the UI fragment shader, let alone write a build script to compile it for us.

## The second frame

There's a detail in `cull` worth revisiting. If we're running the shader once per chunk, why do we check `i` against the number of chunks?

Vulkan dispatches work in groups. At 64 invocations per group, we need two groups to cover a map of 65 chunks. The last 63 invocations have no chunk to work on, so they return immediately. Here's how the renderer works out how many groups to request:

```mach
val groups: u32 = (v.count + map.LANES - 1) / map.LANES;
```

If we change `LANES` in `map.mach` from 64 to 32 and rebuild the game, the shader runs in groups of 32 and the renderer requests three groups instead of two. Imagine keeping a separate copy of that number in the renderer and forgetting to update it. Two groups of 32 would leave the last chunk untouched, and we could spend a good part of the afternoon figuring out why it never shows up.

While I was working on this example, I ran into the opposite problem. I tried letting the shader return early for chunks outside the camera's view as well. Why bother writing a draw command for a chunk that wasn't even on screen?

When I checked the draw buffer after the first frame, I found six chunks marked for drawing, exactly as I expected. Then I moved the camera one column to the left and found eight. In my effort to save a few writes, I'd neglected to tell Vulkan to stop drawing the two chunks that had just gone out of view. Their draw commands were still in the buffer from the previous frame.

This is where it helps to have the same `map.command` function available on the CPU. We can pick any chunk and compare the command the CPU returns with the one the GPU leaves in the buffer. If the CPU returns a draw command with zero instances but the buffer still holds the previous frame's command, it's worth checking whether the shader writes to that slot at all.

## How much of a game can we share?

There's a limit to what we can share. A shader runs with different constraints on the memory it can access, how it gets called and what it can do once it's running. We still have to write a renderer, get the data to the device and make sure the draw waits for the compute shader to finish writing to the buffer. The [shader guide](/docs/shaders.html) covers which parts of Mach we can use on the GPU.

Sharing a language lets us put off some of those decisions until we have a working game. We might start with flat terrain, add hills and eventually let players dig holes in them. If the GPU already updates the terrain, we can use the new heights to calculate visibility right there instead of sending them back to the CPU every frame. We can even keep using the same visibility calculation in the map editor.

I'd like adding the first shader to a Mach project to be about as interesting as adding another source file. There's plenty of interesting work left to do on the game.
