import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/policy-document";
import document from "@/content/legal/terms.json";
import { legalHead } from "@/lib/legal-policy";

export const Route = createFileRoute("/terms")({
  component: () => <LegalDocumentPage kind="terms" document={document} />,
  head: () => legalHead("terms"),
});
