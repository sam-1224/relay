import { Sidebar } from "../sidebar";
import DocumentsClient from "./documents-client";

export default function DocumentsPage() {
  return (
    <div className="flex h-screen">
      <Sidebar active="Documents" />
      <DocumentsClient />
    </div>
  );
}
