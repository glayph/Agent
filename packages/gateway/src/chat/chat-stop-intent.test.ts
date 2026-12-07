import { describe, expect, it, vi } from "vitest"
import { classifySteerMessage, detectStopIntent } from "./chat-turn-runner.js"

function llmReplying(content: string) {
  const complete = vi.fn(async () => ({ choices: [{ message: { content } }] }))
  return { complete }
}

describe("detectStopIntent", () => {
  it("leaves every decision to the model, including questions", async () => {
    const llm = llmReplying('{"stop": false}')
    await expect(detectStopIntent(llm, "তুমি কী করছো?", "tool")).resolves.toBe(false)
    await expect(detectStopIntent(llm, "why did you stop earlier?", "tool")).resolves.toBe(false)
    expect(llm.complete).toHaveBeenCalledTimes(2)
  })

  it("follows the model's answer for stop orders in any language, with no phrase list", async () => {
    const yes = llmReplying('{"stop": true}')
    for (const text of ["Can you stop this task?", "দয়া করে কাজটা বন্ধ করুন?", "আর কাজ করো না", "Stop my task please"]) {
      await expect(detectStopIntent(yes, text, "tool")).resolves.toBe(true)
    }
    expect(yes.complete).toHaveBeenCalledTimes(4)
  })

  it("never stops on wording alone when the model says no", async () => {
    await expect(detectStopIntent(llmReplying('{"stop": false}'), "cancel the task now", "tool")).resolves.toBe(false)
    await expect(detectStopIntent(llmReplying('{"stop": false}'), "also add a summary", "model")).resolves.toBe(false)
  })

  it("does not stop when no model is available", async () => {
    await expect(detectStopIntent(null, "stop it", "tool")).resolves.toBe(false)
  })

  it("accepts a fenced JSON answer", async () => {
    await expect(detectStopIntent(llmReplying('```json\n{"stop": true}\n```'), "stop it", "tool")).resolves.toBe(true)
  })

  it("defaults to not stopping on malformed output or provider failure", async () => {
    await expect(detectStopIntent(llmReplying("yes"), "stop it", "tool")).resolves.toBe(false)
    const failing = { complete: vi.fn(async () => { throw new Error("provider down") }) }
    await expect(detectStopIntent(failing, "stop it", "tool")).resolves.toBe(false)
  })
})

describe("classifySteerMessage", () => {
  it("returns added steps for a task update that is not a stop", async () => {
    const llm = llmReplying('{"stop": false, "addSteps": ["Add a summary", "Send it by email"]}');
    await expect(classifySteerMessage(llm, "সাথে একটা summary-ও লিখবে আর email করবে", "tool")).resolves.toEqual({
      stop: false,
      addSteps: ["Add a summary", "Send it by email"],
    });
  });

  it("never adds steps to a question", async () => {
    const llm = llmReplying('{"stop": false, "addSteps": ["Add a summary"]}');
    // A question is not steering. The model is told so and the code does not guess from punctuation.
    const answering = llmReplying('{"stop": false, "addSteps": []}');
    await expect(classifySteerMessage(answering, "summary-ও কি লিখবে?", "tool")).resolves.toEqual({ stop: false, addSteps: [] });
    expect(answering.complete).toHaveBeenCalledTimes(1);
  });

  it("drops added steps when the model says stop", async () => {
    const llm = llmReplying('{"stop": true, "addSteps": ["Something"]}');
    await expect(classifySteerMessage(llm, "cancel it all", "tool")).resolves.toEqual({ stop: true, addSteps: [] });
  });

  it("sanitizes model output: non-strings and oversized lists are bounded", async () => {
    const llm = llmReplying(JSON.stringify({ stop: false, addSteps: [1, "ok", "  ", "a", "b", "c", "d", "e", "f"] }));
    const result = await classifySteerMessage(llm, "do more", "tool");
    expect(result.addSteps).toEqual(["ok", "a", "b", "c", "d"]);
  });

  it("falls back to no change on malformed output", async () => {
    await expect(classifySteerMessage(llmReplying("not json"), "do more", "tool")).resolves.toEqual({ stop: false, addSteps: [] });
  });
});
