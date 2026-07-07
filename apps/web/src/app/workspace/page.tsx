import WorkspaceClient from "./workspace-client";
import { Sidebar } from "./sidebar";

export default function Workspace() {
  return (
    <div className="flex h-screen">
      <Sidebar active="Tasks" />
      <WorkspaceClient />
    </div>
  );
}
