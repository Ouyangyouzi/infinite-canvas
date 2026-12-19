import { createElement } from "react";
import { definePlugin } from "@infinite-canvas/plugin-sdk";
import { applicationActions } from "@infinite-canvas/plugin-sdk/builtin";
import css from "./style.css?inline";
import { MemoryTopBar } from "./topbar";

const ACTION_ID = "memory-hud:topbar";

export default definePlugin({
    css,
    setup(ctx) {
        return ctx.extensions.contribute(applicationActions, {
            id: ACTION_ID,
            value: {
                transform({ target, items }) {
                    // 只在画布页的顶部状态区（右上角）显示，工作区其他页面的顶栏不出现
                    if (target.variant !== "canvas" || target.region !== "status") return [...items];
                    return [
                        ...items,
                        {
                            id: ACTION_ID,
                            type: "content" as const,
                            title: "内存与显存",
                            content: createElement(MemoryTopBar),
                        },
                    ];
                },
            },
        });
    },
});
