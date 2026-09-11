import { prisma } from "@/lib/prisma";
import { ruleDefinitionSchema, type RuleDefinition } from "@/domain/rule-engine";
import { recordAuditLog } from "@/services/audit-service";

export async function createRule(tenantId: string, actorUserId: string, name: string, definition: RuleDefinition) {
  ruleDefinitionSchema.parse(definition); // throws on invalid DSL — never persisted otherwise
  const rule = await prisma.rule.create({ data: { tenantId, name, definition: definition as never } });
  await recordAuditLog({ tenantId, actorUserId, action: "RULE_CREATED", targetType: "Rule", targetId: rule.id, metadata: { name } });
  return rule;
}

export async function updateRule(tenantId: string, actorUserId: string, ruleId: string, definition: RuleDefinition, enabled: boolean) {
  ruleDefinitionSchema.parse(definition);
  const current = await prisma.rule.findFirstOrThrow({ where: { id: ruleId, tenantId } });
  const rule = await prisma.rule.update({
    where: { id: ruleId },
    data: { definition: definition as never, enabled, version: current.version + 1 },
  });
  await recordAuditLog({ tenantId, actorUserId, action: "RULE_UPDATED", targetType: "Rule", targetId: rule.id, metadata: { version: rule.version } });
  return rule;
}

export async function listRules(tenantId: string) {
  return prisma.rule.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
}
