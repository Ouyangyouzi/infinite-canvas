import type { NodeResourceContribution } from "@infinite-canvas/plugin-sdk";
import { h3ImageTelaNode } from "../nodes/h3-image-tela";

export const h3ImageTelaResource: NodeResourceContribution = {
    resolve: (node) => node.type === h3ImageTelaNode.type && (node.metadata?.storageKey || node.metadata?.content)
        ? { kind: "image", storageKey: node.metadata.storageKey, url: node.metadata.content }
        : null,
};
