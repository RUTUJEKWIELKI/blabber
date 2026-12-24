import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/policy-document";
import document from "@/content/legal/privacy.json";
import { legalHead } from "@/lib/legal-policy";

export const Route = createFileRoute("/privacy")({
  component: () => <LegalDocumentPage kind="privacy" document={document} />,
  head: () => legalHead("privacy"),
});
