import { redirect } from "next/navigation";
import { QaPreview } from "@/features/ai/components/qa-preview";
import { assertQaEnabled } from "@/features/ai/server/qa-service";
import { PERMISSIONS } from "@/lib/permissions";
import { requireBrowserStudioPermission } from "@/server/auth/context";

export default async function AiQaPage() {
  assertQaEnabled(process.env);
  const context = await requireBrowserStudioPermission(PERMISSIONS.AI_USE);
  if (context.role !== "OWNER" && context.role !== "ADMIN") redirect("/dashboard");

  return <QaPreview />;
}