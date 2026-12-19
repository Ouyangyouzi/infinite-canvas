import { contribute, definePlugin } from "@infinite-canvas/plugin-sdk";
import { callScripts, nodeResources, nodes, settings } from "@infinite-canvas/plugin-sdk/builtin";
import { h3ImageTelaCallScript } from "./callScripts/h3-image-tela";
import { h3ImageTelaResource } from "./nodeResources/image";
import { h3ImageTelaNode } from "./nodes/h3-image-tela";
import { overview } from "./settings/overview";
import { setup } from "./setup";

export default definePlugin({
    setup,
    contributions: [
        contribute(nodes, { id: h3ImageTelaNode.type, value: h3ImageTelaNode }),
        contribute(nodeResources, { id: "h3-image-tela:image-resource", value: h3ImageTelaResource }),
        contribute(callScripts, { id: "h3-image-tela:image", value: h3ImageTelaCallScript }),
        contribute(settings, { id: overview.id, value: overview }),
    ],
});
