import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/policy-document";
import document from "@/content/legal/community-guidelines.json";
import { legalHead } from "@/lib/legal-policy";

export const Route = createFileRoute("/community-guidelines")({
  component: () => <LegalDocumentPage kind="guidelines" document={document} />,
  head: () => legalHead("guidelines"),
});
