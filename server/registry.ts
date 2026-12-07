import { setup } from "rivetkit";
import { workspaceActor } from "./actors/workspace.js";
import { resourcesActor } from "./actors/resources.js";
import { projectActor } from "./actors/project.js";

export const registry = setup({
  use: {
    workspace: workspaceActor,
    resources: resourcesActor,
    project: projectActor,
  },
});

export type AppRegistry = typeof registry;
