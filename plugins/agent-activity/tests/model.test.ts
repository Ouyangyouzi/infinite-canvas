import assert from "node:assert/strict";
import test from "node:test";
import { diffNodeSignatures, formatChangeSummary, formatElapsed, toolLabel } from "../src/model";

test("常见画布工具显示可读操作名称", () => {
    assert.equal(toolLabel("canvas_get_state"), "读取画布状态");
    assert.equal(toolLabel("canvas_apply_ops"), "修改画布");
    assert.equal(toolLabel("plugin_demo_tool"), "调用插件工具");
});

test("节点签名差异能区分新增、修改和删除", () => {
    const before = new Map([["a", "1"], ["b", "2"]]);
    const after = new Map([["a", "1"], ["b", "3"], ["c", "4"]]);
    assert.deepEqual(diffNodeSignatures(before, after), {
        added: ["c"],
        updated: ["b"],
        removed: [],
    });
});

test("变更摘要与耗时可读", () => {
    assert.equal(formatChangeSummary({ added: 1, updated: 2, removed: 0, connections: 1 }), "新增 1 · 修改 2 · 连线 1");
    assert.equal(formatElapsed(900), "0.9s");
    assert.equal(formatElapsed(69_000), "1m 09s");
});
