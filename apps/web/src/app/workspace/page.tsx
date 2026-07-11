import WorkspaceClient, { DegradedBanner } from "./workspace-client";
import { Sidebar } from "./sidebar";

export default function Workspace() {
  return (
    <div className="flex h-screen">
      <Sidebar active="Tasks" />
      <div className="flex flex-1 flex-col overflow-hidden">
        <DegradedBanner />
        <WorkspaceClient />
      </div>
    </div>
  );
}
