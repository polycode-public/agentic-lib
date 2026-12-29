#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The CDK app that cdk.json names. To add a stack, add a file to infra/stacks/. This file does not change.

import { readRepositories } from "../../lib/repositories.mjs";
import { namesOf } from "../lib/names.mjs";
import { buildApp } from "../lib/stacks.mjs";

const { app } = await buildApp(namesOf(readRepositories().supervisor));
app.synth();
