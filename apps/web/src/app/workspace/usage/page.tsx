import { Sidebar } from "../sidebar";
import UsageClient from "./usage-client";

export default function UsagePage() {
  return (
    <div className="flex h-screen">
      <Sidebar active="Usage" />
      <UsageClient />
    </div>
  );
}
