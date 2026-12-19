import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");

test("耗时标签使用独立固定浮层并始终位于节点外部", () => {
    const badgeRule = /\.gen-hud-badge\s*\{([\s\S]*?)\}/.exec(css)?.[1] || "";
    assert.match(badgeRule, /position:\s*fixed\s*;/);
    assert.match(badgeRule, /top:\s*0\s*;/);
    assert.match(badgeRule, /left:\s*0\s*;/);
    assert.match(css, /gen-hud-badge\[data-placement="outside-top"\]/);
});
