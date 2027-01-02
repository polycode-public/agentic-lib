// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// plan and apply, from the files to the channel, against the stand-in of YouTube.

import assert from "node:assert/strict";
import { test } from "node:test";
import { CHANNEL, newWorld } from "./world.mjs";

const PAGE = "https://app.example/help";

test("a film is uploaded unlisted, with its texts, and a second run writes nothing", async () => {
  const world = await newWorld({ channel: { playlists: [{ title: "Guides", description: "How to.", films: ["contact"] }] } });
  const { youtube } = world;
  const planned = await world.run("plan");
  assert.equal(planned.status, 0, planned.out);
  assert.match(planned.out, /contact: upload the film, unlisted \(1 upload\)/);
  assert.match(planned.out, /The plan needs 550 units and 1 uploads/);
  assert.equal(youtube.writes.length, 0);

  const applied = await world.run("apply");
  assert.equal(applied.status, 0, applied.out);
  const { id, by, held, old } = world.upload("contact");
  assert.deepEqual([by, held, old], ["program", false, []]);
  const { snippet, status } = youtube.videos.get(id);
  assert.equal(status.privacyStatus, "unlisted");
  assert.equal(snippet.title, "How to contact");
  assert.equal(snippet.description, "The film contact.\n\n0:00 One\n0:12 Two\n0:24 Three");
  assert.match([...youtube.captions.values()][0].text, /00:00:00\.000 --> 00:00:40\.000/);
  assert.ok(youtube.thumbnails.has(id));
  assert.deepEqual(youtube.filmsOf("Guides"), [id]);
  assert.equal([...youtube.playlists.values()][0].status.privacyStatus, "unlisted");

  const before = youtube.writes.length;
  const again = await world.run("apply");
  assert.equal(again.status, 0, again.out);
  assert.match(again.out, /The channel is as the files say\./);
  assert.equal(youtube.writes.length, before);
});

test("each text that changes in a file, or on the channel, is one difference", async () => {
  const world = await newWorld({ channel: { playlists: [{ title: "Guides", films: ["contact"] }] } });
  await world.run("apply");
  world.change("youtube/films/contact/film.json", { title: "A better title", tags: ["forms"] });
  world.write("youtube/films/contact/captions.vtt", world.read("youtube/films/contact/captions.vtt").replace("sends", "writes"));
  world.write("youtube/films/contact/thumbnail.png", "another picture");
  const tracks = [...world.youtube.captions.keys()];
  const { out } = await world.run("plan");
  assert.match(out, /contact: write the title, the tags \(50 units\)\ncontact: write the captions \(450 units\)\ncontact: write the thumbnail \(50 units\)\nThe plan needs 550/);
  await world.run("apply");
  assert.deepEqual([...world.youtube.captions.keys()], tracks);
  assert.match((await world.run("plan")).out, /The channel is as the files say/);

  world.youtube.videos.get(world.upload("contact").id).snippet.title = "Changed by hand";
  assert.match((await world.run("plan")).out, /contact: write the title \(50 units\)/);
});

test("the first upload is a test, and the other films wait for it", async () => {
  const world = await newWorld({ films: ["contact", "orders", "search"] });
  const first = await world.run("apply");
  assert.match(first.out, /note: orders: its upload waits for the next run, because the first upload is a test/);
  assert.equal(world.youtube.videos.size, 1);
  await world.run("apply");
  assert.equal(world.youtube.videos.size, 3);
});

test("a held upload stops the run, and the address of a person's upload takes its place", async () => {
  const world = await newWorld({ films: ["contact", "orders"] });
  world.youtube.holds = true;
  const held = await world.run("apply");
  assert.equal(held.status, 1);
  assert.match(held.out, /Google holds https:\/\/youtu\.be\/\S+ as private, and no person can see it\. The run stopped/);
  const { id } = world.upload("contact");
  assert.equal(world.upload("contact").held, true);
  assert.match((await world.run("check")).out, /held {4}contact/);

  const byHand = world.youtube.addVideo({ snippet: { title: "By hand" }, status: { privacyStatus: "unlisted" } });
  const adopted = await world.run("adopt", "contact", `https://studio.youtube.com/video/${byHand}/edit`);
  assert.equal(adopted.status, 0, adopted.out);
  assert.deepEqual([world.upload("contact").id, world.upload("contact").by, world.upload("contact").old], [byHand, "person", [id]]);

  // While Google holds the project, no other film goes up. The texts of the film by hand do.
  const next = await world.run("apply");
  assert.equal(next.status, 0, next.out);
  assert.match(next.out, /note: orders: no upload, because Google holds the uploads of this project/);
  assert.equal(world.youtube.videos.get(byHand).snippet.title, "How to contact");
  assert.equal(world.youtube.videos.size, 2);
  assert.match((await world.run("check")).out, new RegExp(`there {3}contact: https://youtu.be/${byHand}`));

  world.youtube.holds = false;
  const audited = await world.run("apply", "--audited");
  assert.equal(audited.status, 0, audited.out);
  assert.equal(world.youtube.videos.get(world.upload("orders").id).status.privacyStatus, "unlisted");
  assert.equal(world.json("youtube/channel.json").held, undefined);
});

test("a film of another channel is not adopted", async () => {
  const world = await newWorld();
  const id = world.youtube.addVideo({ snippet: {}, status: { privacyStatus: "public" } });
  world.youtube.videos.get(id).snippet.channelId = `UC${"b".repeat(22)}`;
  assert.match((await world.run("adopt", "contact", `https://youtu.be/${id}`)).out, new RegExp(`is not on the channel ${CHANNEL}`));
  assert.equal((await world.run("adopt", "contact", "https://example.org/x")).status, 2);
});

test("an old recording goes only when each page has the new address and the new film is as open", async () => {
  const world = await newWorld();
  const { youtube } = world;
  await world.run("apply");
  const { id: old } = world.upload("contact");
  youtube.videos.get(old).status.privacyStatus = "public";
  world.record("contact", "two");
  await world.take("contact");
  assert.match((await world.run("apply")).out, /contact: upload the new recording, unlisted/);
  const { id } = world.upload("contact");
  assert.deepEqual(world.upload("contact").old, [old]);
  const privacy = () => youtube.videos.get(old).status.privacyStatus;
  const stays = async (why) => {
    const { out } = await world.run("apply");
    assert.match(out, why);
    assert.equal(privacy(), "public");
  };

  await stays(/the old \S+ stays, because film\.json does not say with pages/);
  world.change("youtube/films/contact/film.json", { pages: [PAGE] });
  await stays(/these pages do not have the new address alone: https:\/\/app\.example\/help/);
  youtube.pages[PAGE] = `<iframe src="https://www.youtube.com/embed/${old}"></iframe> ${id}`;
  await stays(/these pages do not have the new address alone/);
  youtube.pages[PAGE] = `<iframe src="https://www.youtube.com/embed/${id}"></iframe>`;
  await stays(/the new one is unlisted/);
  youtube.videos.get(id).status.privacyStatus = "public";
  assert.match((await world.run("apply")).out, /contact: make the old \S+ private \(50 units\)/);
  assert.equal(privacy(), "private");
  assert.equal(youtube.videos.get(old).status.embeddable, true);
  assert.deepEqual(world.upload("contact").old, []);
});

test("an old recording stays while the new one is private, or while YouTube did not keep the new one", async () => {
  for (const [state, why] of [[{ privacyStatus: "private" }, /the new one is private/], [{ privacyStatus: "public", uploadStatus: "rejected" }, /YouTube has the new one as rejected/], [{ privacyStatus: "public", uploadStatus: "uploaded" }, /YouTube has the new one as uploaded/]]) {
    const world = await newWorld();
    const { youtube } = world;
    world.change("youtube/films/contact/film.json", { pages: [] });
    await world.run("apply");
    const { id: old } = world.upload("contact");
    youtube.videos.get(old).status.privacyStatus = "public";
    world.record("contact", "two");
    await world.take("contact");
    await world.run("apply");
    Object.assign(youtube.videos.get(world.upload("contact").id).status, state);
    const { out } = await world.run("apply");
    assert.match(out, why);
    assert.equal(youtube.videos.get(old).status.privacyStatus, "public", JSON.stringify(state));
  }
});

test("a film that is gone is named, and nothing is uploaded in its place", async () => {
  const world = await newWorld();
  await world.run("apply");
  world.youtube.videos.clear();
  const { status, out } = await world.run("apply");
  assert.equal(status, 0);
  assert.match(out, /note: contact: \S+ is gone from YouTube\. To upload the film again, delete youtube\/films\/contact\/upload\.json/);
  assert.equal(world.youtube.videos.size, 0);
});

test("a playlist gets the order of its file, and loses what the file does not name", async () => {
  const films = ["a", "b", "c", "d"];
  const world = await newWorld({ films, channel: { playlists: [{ title: "Guides", films }] } });
  await world.run("apply");
  await world.run("apply");
  const names = () => world.youtube.filmsOf("Guides").map((id) => films.find((name) => world.upload(name).id === id));
  assert.deepEqual(names(), films);
  const [playlist] = world.json("youtube/channel.json").playlists;
  assert.ok(playlist.id);
  world.change("youtube/channel.json", { playlists: [{ ...playlist, films: ["d", "b", "a"] }] });
  await world.run("apply");
  assert.deepEqual(names(), ["d", "b", "a"]);
  assert.match((await world.run("plan")).out, /The channel is as the files say/);
});

test("a public playlist never shows a film that is not public", async () => {
  const world = await newWorld({ films: ["contact", "orders"], channel: { playlists: [{ title: "Guides", films: ["contact", "orders"] }] } });
  const { youtube } = world;
  await world.run("apply");
  const { id: old } = world.upload("contact");
  youtube.videos.get(old).status.privacyStatus = "public";
  [...youtube.playlists.values()][0].status.privacyStatus = "public";
  assert.match((await world.run("apply")).out, /note: orders: it is not in the playlist "Guides", because the playlist is public and the film is not/);
  assert.deepEqual(youtube.filmsOf("Guides"), [old]);

  // A new recording takes the place of the old one when a person has made it public.
  world.record("contact", "two");
  await world.take("contact");
  await world.run("apply");
  assert.deepEqual(youtube.filmsOf("Guides"), [old]);
  const { id } = world.upload("contact");
  youtube.videos.get(id).status.privacyStatus = "public";
  await world.run("apply");
  assert.deepEqual(youtube.filmsOf("Guides"), [id]);
});

test("a plan that is larger than a day goes on day by day, and no film stays with half of its texts", async () => {
  const films = ["a", "b", "c", "d", "e"];
  const world = await newWorld({ films, channel: { quota: { units: 1100 }, playlists: [{ title: "Guides", films }] } });
  const { youtube } = world;
  await world.run("apply");
  const isWhole = (name) => {
    const { id } = world.upload(name) ?? {};
    const tracks = [...youtube.captions.values()].filter(({ videoId }) => videoId === id).length;
    return [Boolean(id), tracks === 1, youtube.thumbnails.has(id)];
  };
  const made = () => films.filter((name) => world.upload(name));
  assert.deepEqual(made(), ["a"]);

  world.later(13);
  const { out: planned } = await world.run("plan");
  assert.match(planned, /The plan needs 2000 units and 4 uploads/);
  assert.match(planned, /That takes 2 days, because a day has a limit\. Today takes 8 of the 16 steps\./);
  const before = youtube.writes.length;
  const first = await world.run("apply");
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /8 steps are left, for d, e, playlist "Guides"\. The next day starts at midnight Pacific time/);
  assert.ok(youtube.writes.length > before);
  assert.deepEqual(made(), ["a", "b", "c"]);

  // The same day again: nothing is written, and the run says so.
  const same = youtube.writes.length;
  const again = await world.run("apply");
  assert.equal(again.status, 0, again.out);
  assert.match(again.out, /Today takes none/);
  assert.equal(youtube.writes.length, same);

  for (let day = 2; !/The channel is as the files say/.test((await world.run("plan")).out); day += 1) {
    assert.ok(day < 6, "it comes to an end");
    world.later(24);
    const { status, out } = await world.run("apply");
    assert.equal(status, 0, out);
    for (const name of made()) assert.deepEqual(isWhole(name), [true, true, true], `${name} on day ${day}`);
    assert.ok(JSON.parse(world.read("target/youtube/units.json")).units <= 1100);
  }
  assert.deepEqual(youtube.filmsOf("Guides"), films.map((name) => world.upload(name).id));
});

test("a film that one whole day does not take stops with the reason, and the others go up", async () => {
  const world = await newWorld({ channel: { quota: { units: 300 } } });
  const { status, out } = await world.run("apply");
  assert.equal(status, 1);
  assert.match(out, /No day takes these: contact\. .*Write it in "quota" of youtube\/channel\.json/);
  assert.equal(world.youtube.writes.length, 0);
  world.change("youtube/channel.json", { quota: { units: 500 } });
  assert.equal((await world.run("apply")).status, 0);
  world.change("youtube/films/contact/film.json", { title: "Another" });
  const { out: late } = await world.run("apply");
  assert.match(late, /1 steps? (?:are|is) left, for contact/);
  assert.equal(world.youtube.videos.get(world.upload("contact").id).snippet.title, "How to contact");
  world.later(13);
  assert.equal((await world.run("apply")).status, 0);
  assert.equal(world.youtube.videos.get(world.upload("contact").id).snippet.title, "Another");
});

test("a film that a broken run left with half of its texts comes before each new upload", async () => {
  const world = await newWorld({ films: ["b", "a"] });
  await world.run("apply");
  const [done, next] = world.upload("a") ? ["a", "b"] : ["b", "a"];
  const { captions: _captions, ...half } = world.upload(done);
  world.write(`youtube/films/${done}/upload.json`, half);
  world.record(next, "two");
  await world.take(next);
  const { out } = await world.run("apply");
  assert.ok(out.indexOf(`> ${done}: write the captions`) < out.indexOf(`> ${next}: upload`), out);
});

test("a run that stops after the upload does not upload the film again", async () => {
  const world = await newWorld();
  let isFull = true;
  world.youtube.before = ({ resource, method }) => (isFull && resource === "captions" && method === "POST" ? new Response(JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }), { status: 403 }) : undefined);
  const stopped = await world.run("apply");
  assert.equal(stopped.status, 1);
  assert.match(stopped.out, /Google's quota for today is used/);
  isFull = false;
  assert.equal((await world.run("apply")).status, 0);
  assert.equal(world.youtube.videos.size, 1);
  assert.equal(world.youtube.captions.size, 1);
});

test("a film that is on the channel and in no file is not uploaded again", async () => {
  // The program was stopped after the upload, or another clone of the repository made it and nobody committed the files.
  const world = await newWorld({ films: ["contact", "orders"] });
  await world.run("apply");
  const { id } = world.upload("contact");
  world.write("youtube/films/contact/upload.json", "null");
  const { status, out } = await world.run("apply");
  assert.equal(status, 0, out);
  assert.match(out, new RegExp(`note: contact: no upload, because https://youtu\\.be/${id} is on the channel with its title, and no file names it`));
  assert.deepEqual([...world.youtube.videos.values()].map(({ snippet }) => snippet.title), ["How to contact", "How to orders"]);
  assert.equal((await world.run("adopt", "contact", `https://youtu.be/${id}`)).status, 0);
  await world.run("apply");
  assert.match((await world.run("plan")).out, /The channel is as the files say/);

  // An old recording that the program made private is no such film.
  world.youtube.videos.get(id).status.privacyStatus = "private";
  world.write("youtube/films/contact/upload.json", "null");
  await world.run("apply");
  assert.equal(world.youtube.videos.size, 3);
});

test("an upload whose answer has no address stops, and is not written as an upload", async () => {
  const world = await newWorld();
  world.youtube.before = ({ url, body }) => (url.pathname.startsWith("/session/") && body ? new Response("{}") : undefined);
  const { status, out } = await world.run("apply");
  assert.equal(status, 1);
  assert.match(out, /YouTube took the film and gave no address/);
  assert.equal(world.upload("contact"), null);
});

test("an upload whose connection breaks goes on, and captions wait until YouTube knows the film", async () => {
  const world = await newWorld();
  const film = world.read("target/film/contact/contact.mp4");
  let broken = 0;
  let unknown = 2;
  let sent = "";
  world.youtube.before = ({ url, resource, body, method }) => {
    if (url.pathname.startsWith("/session/")) {
      if (!body) return new Response(null, { status: 308, headers: { range: `bytes=0-${sent.length - 1}` } });
      if (broken++ === 0) {
        sent = body.slice(0, 100);
        throw new TypeError("fetch failed");
      }
      assert.equal(sent + body, film);
      const id = world.youtube.addVideo({ snippet: { title: "x" }, status: { privacyStatus: "unlisted" } });
      return new Response(JSON.stringify({ id }));
    }
    if (resource === "captions" && method === "POST" && unknown-- > 0) return new Response("{}", { status: 404 });
    return undefined;
  };
  const { status, out } = await world.run("apply");
  assert.equal(status, 0, out);
  const ranges = world.youtube.requests.filter(({ url }) => url.pathname.startsWith("/session/")).map(({ headers }) => headers["content-range"]);
  assert.deepEqual(ranges, [undefined, `bytes */${film.length}`, `bytes 100-${film.length - 1}/${film.length}`]);
});

test("take leaves the question on children to a person, and keeps the words of a person", async () => {
  const world = await newWorld({ films: [] });
  world.record("contact");
  await world.take("contact");
  const film = "youtube/films/contact/film.json";
  assert.equal(world.json(film).madeForKids, null);
  assert.match((await world.run("plan")).out, /must say with madeForKids/);
  world.change(film, { title: "My title", madeForKids: true });
  world.write("youtube/films/contact/description.txt", "My words.");
  world.record("contact", "two");
  await world.take("contact");
  assert.deepEqual([world.json(film).title, world.json(film).madeForKids], ["My title", true]);
  assert.equal(world.read("youtube/films/contact/description.txt"), "My words.");
});

test("the consent for another channel writes nothing", async () => {
  const world = await newWorld({ channel: { channel: `UC${"b".repeat(22)}` } });
  const { status, out } = await world.run("apply");
  assert.equal(status, 1);
  assert.match(out, /The consent is for the channel UCa+ \(The channel\)/);
  assert.equal(world.youtube.writes.length, 0);
});

for (const [what, change, message] of [
  ["a title that is too long", { title: "x".repeat(101) }, /the title must have 1 to 100 characters/],
  ["a mark that YouTube refuses", { title: "a < b" }, /takes no < and no >/],
  ["no word on children", { madeForKids: undefined }, /madeForKids/],
  ["an unknown key", { privacy: "public" }, /unknown key "privacy"/],
  ["a thumbnail that is absent", { thumbnail: "other.png" }, /other\.png is missing/],
]) {
  test(`a film with ${what} stops the run before the first call`, async () => {
    const world = await newWorld();
    world.change("youtube/films/contact/film.json", change);
    const { status, out } = await world.run("apply");
    assert.equal(status, 1);
    assert.match(out, message);
    assert.equal(world.youtube.requests.length, 0);
  });
}

test("a second apply at the same time writes nothing, and one that broke off holds no later one", async () => {
  const world = await newWorld();
  const { youtube } = world;
  let second;
  youtube.before = ({ method, resource }) => {
    if (method === "POST" && resource === "videos" && !second) second = world.run("apply");
  };
  const { fetch } = youtube;
  // The first run waits in the middle of its upload until the second one has ended.
  let waits = true;
  youtube.fetch = async (...given) => {
    if (String(given[0]).includes("/session/") && waits) {
      waits = false;
      await second;
    }
    return fetch(...given);
  };
  const first = await world.run("apply");
  assert.equal(first.status, 0, first.out);
  const { status, out } = await second;
  assert.equal(status, 1, out);
  assert.match(out, /Another bin\/youtube apply runs here/);
  assert.equal(youtube.videos.size, 1);
  assert.equal(world.read("target/youtube/apply.lock"), undefined);

  // A process that is gone.
  world.write("target/youtube/apply.lock", "4194999");
  assert.equal((await world.run("apply")).status, 0);
  assert.equal(world.read("target/youtube/apply.lock"), undefined);
});

test("a run that goes over midnight Pacific counts what it does on each day, and the next run has the rest", async () => {
  const films = ["a", "b", "c"];
  const world = await newWorld({ films, channel: { quota: { units: 1100 } } });
  await world.run("apply");
  world.later(24);
  const before = world.youtube.before;
  let writes = 0;
  world.youtube.before = ({ method, resource }) => {
    if (method === "POST" && resource === "captions" && (writes += 1) === 1) world.later(13);
  };
  const { status, out } = await world.run("apply");
  assert.equal(status, 0, out);
  world.youtube.before = before;
  const { units } = world.json("target/youtube/units.json");
  assert.ok(units > 450 && units < 1100, String(units));
  assert.match((await world.run("plan")).out, /The channel is as the files say/);
  assert.ok([...world.youtube.videos.values()].every(({ status: { privacyStatus } }) => privacyStatus === "unlisted"));
  assert.equal(world.youtube.videos.size, 3);
});
