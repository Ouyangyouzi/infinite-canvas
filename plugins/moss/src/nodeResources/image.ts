import type { NodeResourceContribution } from "@infinite-canvas/plugin-sdk";
import { mossNode } from "../nodes/moss";

export const mossImageResource: NodeResourceContribution = {
    resolve: (node) => node.type === mossNode.type && (node.metadata?.storageKey || node.metadata?.content)
        ? { kind: "image", storageKey: node.metadata.storageKey, url: node.metadata.content }
        : null,
};
