// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// The alarms of prod, a few for each stack. buildApp gives each stack to watch(), so a new function has its alarms with no line of
// its own. An alarm sends nothing: bin/operation reads it and opens the issue.
//
// The end of a description says which cause the alarm belongs to. Alarms of one cause share one issue, and an alarm with no such
// end is not read. The cause is the stack.

import { Duration, Token } from "aws-cdk-lib";
import { Distribution } from "aws-cdk-lib/aws-cloudfront";
import { Alarm, ComparisonOperator, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import { Function as LambdaFunction } from "aws-cdk-lib/aws-lambda";

export const causeEnd = (cause, repository) => `[cause ${cause} of ${repository}]`;

export function watch(stack, { repository, prefix, region }) {
  // The watch asks for the names that start with the prefix, so a stack with a name of its own gets it too, and its capitals stay.
  const start = stack.stackName.startsWith(`${prefix}-`) ? stack.stackName : `${prefix}-${stack.stackName}`;
  // Two functions can have the same id in two constructs, so the path in the stack is the name.
  const nameOf = ({ node }) => node.path.slice(stack.node.path.length + 1).replaceAll("/", "-");
  // lib/operation/aws.mjs reads two regions.
  const isRead = Token.isUnresolved(stack.region) || [region, "us-east-1"].includes(stack.region);
  const alarm = (construct, what, description, metric, more) => {
    if (!isRead) throw new Error(`the stack ${stack.stackName} is in ${stack.region}. bin/operation reads alarms in ${region} and us-east-1, so a fault there has no issue`);
    new Alarm(stack, `${nameOf(construct)}${what}Alarm`, {
      alarmName: `${start}-${`${nameOf(construct)}-${what}`.toLowerCase()}`,
      alarmDescription: `${description} ${causeEnd(stack.stackName, repository)}`,
      metric,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      // A time with no request is a good time.
      treatMissingData: TreatMissingData.NOT_BREACHING,
      evaluationPeriods: 1,
      ...more,
    });
  };
  const five = { period: Duration.minutes(5) };
  for (const one of stack.node.findAll()) {
    if (one instanceof LambdaFunction) {
      // One error can be one strange request. Three in five minutes are a fault.
      alarm(one, "Errors", `The function ${nameOf(one)} ended with an error three times in five minutes.`, one.metricErrors({ ...five, statistic: "Sum" }), { threshold: 3 });
      // Each throttle is a person who got no answer.
      alarm(one, "Throttles", `The function ${nameOf(one)} refused ten requests in five minutes, because its limit was reached.`, one.metricThrottles({ ...five, statistic: "Sum" }), { threshold: 10 });
    }
    if (one instanceof Distribution) {
      // It sees what no function sees: an origin that does not answer. Two of three times, because few requests make a high rate.
      alarm(one, "Rate5xx", "One answer in twenty was an error of the server.", one.metric5xxErrorRate({ ...five, statistic: "Average" }), { threshold: 5, evaluationPeriods: 3, datapointsToAlarm: 2 });
    }
  }
}
