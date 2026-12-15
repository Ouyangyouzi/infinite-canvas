import { contribute, definePlugin } from "@infinite-canvas/plugin-sdk";
import { callScripts, nodeResources, nodes, settings } from "@infinite-canvas/plugin-sdk/builtin";
import { telaCallScript } from "./callScripts/tela";
import { telaVideoResource } from "./nodeResources/video";
import { telaNode } from "./nodes/tela";
import { overview } from "./settings/overview";
import { setup } from "./setup";

export default definePlugin({
    setup,
    contributions: [
        contribute(nodes, { id: telaNode.type, value: telaNode }),
        contribute(nodeResources, { id: "tela-h3:video-resource", value: telaVideoResource }),
        contribute(callScripts, { id: "tela-h3:video", value: telaCallScript }),
        contribute(settings, { id: overview.id, value: overview }),
    ],
});
