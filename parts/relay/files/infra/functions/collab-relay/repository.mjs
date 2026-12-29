// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Polycode Limited

// The one table of the relay. Partition key `pk`, sort key `sk`, TTL attribute `expiresAt`:
//   party#<party> / key          the party's OpenSSH public key
//   party#<party> / seq          the highest seq that the relay accepted from the party
//   inbox#<party> / msg#<id>     a stored message, until the party acknowledges it or it expires
//   connections   / <id>         an open WebSocket connection and its party

import { DeleteCommand, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const MESSAGE_TTL_SECONDS = 7 * 24 * 60 * 60;
// API Gateway closes a WebSocket connection after two hours, so an older row is stale.
const CONNECTION_TTL_SECONDS = 3 * 60 * 60;
const SEQ_DIGITS = 16;

const epochSeconds = (nowMs) => Math.floor(nowMs / 1000);
// DynamoDB removes an expired item up to days late, so a read must not trust its presence.
const live = (item, nowMs) => item.expiresAt === undefined || item.expiresAt > epochSeconds(nowMs);

/**
 * The id of a message: its seq zero-padded to 16 digits, so ids sort in seq order, a dot, and its
 * sender.
 *
 * @param {string} from
 * @param {number} seq
 */
export function messageId(from, seq) {
  return `${String(seq).padStart(SEQ_DIGITS, "0")}.${from}`;
}

/**
 * The relay's repository over a DynamoDB document client.
 *
 * @param {object} args
 * @param {string} args.tableName
 * @param {{send: (command: object) => Promise<object>}} args.client a DynamoDBDocumentClient
 */
export function createDynamoDbRepository({ tableName, client }) {
  if (!tableName) throw new Error("the relay repository needs the table name");

  async function queryAll(input) {
    const items = [];
    let ExclusiveStartKey;
    do {
      const page = await client.send(new QueryCommand({ TableName: tableName, ...input, ExclusiveStartKey }));
      items.push(...(page.Items ?? []));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  const remove = (pk, sk) => client.send(new DeleteCommand({ TableName: tableName, Key: { pk, sk } }));

  return {
    async getPartyKey(party, nowMs = Date.now()) {
      const { Item } = await client.send(new GetCommand({ TableName: tableName, Key: { pk: `party#${party}`, sk: "key" } }));
      return Item && live(Item, nowMs) ? Item.publicKey : null;
    },

    // A new key clears the party's seq, because a new VM starts its sequence again. The same key
    // again changes nothing, so a replayed registration cannot reset the sequence.
    async putPartyKey(party, publicKey, nowMs) {
      const { Attributes } = await client.send(
        new PutCommand({
          TableName: tableName,
          Item: { pk: `party#${party}`, sk: "key", publicKey, registeredAt: new Date(nowMs).toISOString() },
          ReturnValues: "ALL_OLD",
        }),
      );
      const changed = Attributes?.publicKey !== publicKey;
      if (changed) await remove(`party#${party}`, "seq");
      return { changed };
    },

    // One conditional write, so two requests with the same seq cannot both pass.
    async advanceSeq(party, seq) {
      try {
        await client.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pk: `party#${party}`, sk: "seq" },
            UpdateExpression: "SET lastSeq = :seq",
            ConditionExpression: "attribute_not_exists(lastSeq) OR lastSeq < :seq",
            ExpressionAttributeValues: { ":seq": seq },
          }),
        );
        return true;
      } catch (error) {
        if (error?.name === "ConditionalCheckFailedException") return false;
        throw error;
      }
    },

    async putMessage({ from, to, seq, ts, sig, body }, nowMs) {
      const id = messageId(from, seq);
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: {
            pk: `inbox#${to}`,
            sk: `msg#${id}`,
            id,
            from,
            to,
            seq,
            ts,
            sig,
            body,
            receivedAt: new Date(nowMs).toISOString(),
            expiresAt: epochSeconds(nowMs) + MESSAGE_TTL_SECONDS,
          },
        }),
      );
      return id;
    },

    // Oldest first: the sort key holds the zero-padded seq.
    async listMessages(party, nowMs) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
        ExpressionAttributeValues: { ":pk": `inbox#${party}`, ":prefix": "msg#" },
        ScanIndexForward: true,
      });
      return items
        .filter((item) => live(item, nowMs))
        .map(({ id, from, to, seq, ts, sig, body }) => ({ id, from, to, seq, ts, sig, body }));
    },

    async deleteMessage(party, id) {
      await remove(`inbox#${party}`, `msg#${id}`);
    },

    async putConnection(connectionId, party, nowMs) {
      await client.send(
        new PutCommand({
          TableName: tableName,
          Item: {
            pk: "connections",
            sk: connectionId,
            party,
            connectedAt: new Date(nowMs).toISOString(),
            expiresAt: epochSeconds(nowMs) + CONNECTION_TTL_SECONDS,
          },
        }),
      );
    },

    async deleteConnection(connectionId) {
      await remove("connections", connectionId);
    },

    // The open connections of one party, or of every party when `party` is undefined.
    async listConnections(party, nowMs) {
      const items = await queryAll({ KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": "connections" } });
      return items
        .filter((item) => live(item, nowMs) && (party === undefined || item.party === party))
        .map((item) => ({ connectionId: item.sk, party: item.party }));
    },
  };
}
