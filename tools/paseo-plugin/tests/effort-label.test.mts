// 思考强度的显示名照 Paseo 给的 thinkingOptions[].label 原样留（server/providers.ts），弹框、模型表、派出去的提示都写它；
// Paseo 没给显示名的退回编号。整份快照和压缩快照（档另放在 thinkingSets）都要留得住。家名、模型名都是造的。
// 跑法：npm test。
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { offeredFromSnapshot, type Snapshot } from "../server/providers.ts";
import { choicesOf, effortName, findOffered, type ListGroup, listInput, valueText } from "../shared/models.ts";

const FULL = {
  entries: [
    {
      provider: "zz-full",
      label: "Full Kit",
      status: "ready",
      enabled: true,
      models: [
        {
          provider: "zz-full",
          id: "full-big",
          label: "Full Big",
          thinkingOptions: [
            { id: "lo", label: "Low" },
            { id: "xhi", label: "Extra High", isDefault: true },
            { id: "bare", label: "" },
          ],
        },
        { provider: "zz-full", id: "full-small", label: "Full Small" },
      ],
    },
  ],
} as unknown as Snapshot;

const COMPACT = {
  entries: [],
  compactSnapshot: {
    entries: [
      {
        provider: "zz-small",
        label: "Small Kit",
        status: "ready",
        enabled: true,
        models: [
          { id: "small-a", label: "Small A", thinkingSet: 0 },
          { id: "small-b", label: "Small B" },
        ],
      },
    ],
    thinkingSets: [{ options: [{ id: "think", label: "Think Hard" }, { id: "max", label: "max" }], defaultOptionId: "think" }],
  },
} as unknown as Snapshot;

describe("思考强度的显示名", () => {
  test("整份快照：照 thinkingOptions[].label 原样留，空的退回编号；编号清单、默认档照旧", () => {
    const [kit] = offeredFromSnapshot(FULL);
    const big = kit!.models.find((m) => m.id === "full-big")!;
    assert.deepEqual(big.efforts, ["lo", "xhi", "bare"]);
    assert.equal(big.defaultEffort, "xhi");
    assert.deepEqual(big.effortLabels, { lo: "Low", xhi: "Extra High", bare: "bare" });
    assert.deepEqual(kit!.models.find((m) => m.id === "full-small")!.effortLabels, {});
  });

  test("压缩快照：从 thinkingSets 里取显示名", () => {
    const [kit] = offeredFromSnapshot(COMPACT);
    assert.deepEqual(kit!.models.find((m) => m.id === "small-a")!.effortLabels, { think: "Think Hard", max: "max" });
    assert.deepEqual(kit!.models.find((m) => m.id === "small-b")!.effortLabels, {});
  });

  test("哪里写都用显示名：弹框能选的带着它，模型表一行写它，没给显示名的写编号", () => {
    const offered = offeredFromSnapshot(FULL);
    const choice = choicesOf(offered).find((c) => c.id === "full-big")!;
    assert.deepEqual(choice.effortLabels, { lo: "Low", xhi: "Extra High", bare: "bare" });
    const pick = { provider: "zz-full", model: "full-big", effort: "xhi" };
    assert.equal(effortName(findOffered(offered, pick), "xhi"), "Extra High");
    assert.equal(effortName(undefined, "xhi"), "xhi");
    assert.equal(effortName({ effortLabels: undefined }, "xhi"), "xhi", "命令行取的清单没有显示名");
    assert.equal(valueText(pick, offered), "Full Kit · Full Big · Extra High");
    // 清单里没这个模型（那一家停用了、没了）：借别的模型同一档的名字，没有一个模型给过的写编号
    assert.equal(valueText({ provider: "zz-gone", model: "gone-1", effort: "xhi" }, offered), "zz-gone · gone-1 · Extra High");
    assert.equal(valueText({ provider: "zz-gone", model: "gone-1", effort: "ultra" }, offered), "zz-gone · gone-1 · ultra");
  });

  test("交给 pg 的清单照旧只交编号（pg models list-set 不认显示名）", () => {
    const listed = (listInput(offeredFromSnapshot(FULL))["zz-full"] as ListGroup).models[0]!;
    assert.deepEqual(listed, { id: "full-big", model: "Full Big", thinkingOptionIds: ["lo", "xhi", "bare"], defaultThinkingOptionId: "xhi" });
  });
});
