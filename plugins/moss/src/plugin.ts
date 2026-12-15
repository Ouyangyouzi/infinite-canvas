import { contribute, definePlugin } from "@infinite-canvas/plugin-sdk";
import { callScripts, nodeResources, nodes, settings } from "@infinite-canvas/plugin-sdk/builtin";
import { mossCallScript } from "./callScripts/moss";
import { mossImageResource } from "./nodeResources/image";
import { mossNode } from "./nodes/moss";
import { overview } from "./settings/overview";
import { setup } from "./setup";

export default definePlugin({
    setup,
    contributions: [
        contribute(nodes, { id: mossNode.type, value: mossNode }),
        contribute(nodeResources, { id: "moss:image-resource", value: mossImageResource }),
        contribute(callScripts, { id: "moss:image", value: mossCallScript }),
        contribute(settings, { id: overview.id, value: overview }),
    ],
});
