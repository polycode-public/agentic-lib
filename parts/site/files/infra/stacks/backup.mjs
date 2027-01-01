// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// An option of the site, off until `backups: true` in site/settings.mjs. A copy each day of each table, bucket or disk of this
// repository that has the tag backup=daily, kept for 35 days, and a drill each month that restores the newest copy, says whether it
// worked and deletes what it restored. Give the tag in the file of a stack: Tags.of(table).add("backup", "daily").

import { Stack } from "aws-cdk-lib";
import * as backup from "aws-cdk-lib/aws-backup";
import * as iam from "aws-cdk-lib/aws-iam";
import settings from "../../site/settings.mjs";

const reason = "AWS Backup can copy and restore a kind of resource only with its managed policies, and the role is for that service alone";
export const allow = { "Role1ABCC5F0: a managed policy": reason };

export function create(app, { id, env, names, on = settings.backups }) {
  if (!on || names.stage !== "prod") return null;
  const stack = new Stack(app, id, { env, description: `${names.project}: backups and the restore drill` });
  const managed = (name) => iam.ManagedPolicy.fromAwsManagedPolicyName(`service-role/${name}`);
  const role = new iam.Role(stack, "Role", { assumedBy: new iam.ServicePrincipal("backup.amazonaws.com"), managedPolicies: [managed("AWSBackupServiceRolePolicyForBackup"), managed("AWSBackupServiceRolePolicyForRestores")], description: `${id}: copies and restores` });
  // The vault stays when the stack goes, because it holds the copies.
  const vault = new backup.BackupVault(stack, "Vault", { backupVaultName: id });
  const plan = new backup.CfnBackupPlan(stack, "Plan", {
    backupPlan: { backupPlanName: id, backupPlanRule: [{ ruleName: "daily", targetBackupVault: vault.backupVaultName, scheduleExpression: "cron(23 3 * * ? *)", startWindowMinutes: 60, completionWindowMinutes: 360, lifecycle: { deleteAfterDays: 35 } }] },
  });
  const tagged = [{ key: "aws:ResourceTag/backup", value: "daily" }, { key: "aws:ResourceTag/repository", value: names.repository }];
  new backup.CfnBackupSelection(stack, "Selection", {
    backupPlanId: plan.ref,
    backupSelection: { selectionName: id, iamRoleArn: role.roleArn, resources: ["*"], conditions: { StringEquals: tagged.map(({ key, value }) => ({ ConditionKey: key, ConditionValue: value })) } },
  });
  const words = id.replace(/[^A-Za-z0-9]/g, "_");
  const drill = new backup.CfnRestoreTestingPlan(stack, "Drill", {
    restoreTestingPlanName: words,
    scheduleExpression: "cron(23 9 1 * ? *)",
    recoveryPointSelection: { algorithm: "LATEST_WITHIN_WINDOW", includeVaults: [vault.backupVaultArn], recoveryPointTypes: ["SNAPSHOT"], selectionWindowDays: 7 },
  });
  const tables = new backup.CfnRestoreTestingSelection(stack, "DrillTables", { restoreTestingPlanName: words, restoreTestingSelectionName: "tables", protectedResourceType: "DynamoDB", protectedResourceArns: ["*"], iamRoleArn: role.roleArn, validationWindowHours: 24 });
  tables.addResourceDependency(drill);
  return stack;
}

// A copy is proved by the drill, which the skill site says how to read.
export const prove = async () => "the backups run each day, and the drill on the first day of each month";
