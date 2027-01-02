// SPDX-License-Identifier: MIT
// Copyright (C) 2026-2027 Polycode Limited

// Reads what the plan compares with the files: the films and the playlists of the channel, and the pages that show a film.

/** Whether each page of a film has its new address, and whether it still has an old one. */
async function readPages(film, fetch) {
  const pages = [];
  for (const address of film.pages ?? []) {
    try {
      const response = await fetch(address, { headers: { "cache-control": "no-cache" } });
      const text = response.ok ? await response.text() : undefined;
      const old = film.upload.old.some((id) => text?.includes(id));
      pages.push({ address, good: Boolean(text?.includes(film.upload.id)) && !old });
    } catch {
      pages.push({ address, good: false });
    }
  }
  return pages;
}

export async function readLive({ youtube, films, channel, fetch }) {
  const ids = films.flatMap(({ upload }) => (upload ? [upload.id, ...(upload.old ?? [])] : []));
  const videos = new Map((await youtube.videos(ids)).map((video) => [video.id, video]));
  const playlists = new Map();
  const own = channel.playlists.length > 0 ? await youtube.playlists() : [];
  for (const { id, title } of channel.playlists) {
    // By its title too: the id is absent when a run stopped before it was written.
    const live = own.find((one) => one.id === id) ?? own.find((one) => one.snippet.title === title);
    if (live) playlists.set(title, { ...live, items: await youtube.playlistItems(live.id) });
  }
  // A film can be on the channel and in no file: a run was stopped after the upload, or nobody committed upload.json.
  const isNew = films.some(({ upload, recording }) => !upload || upload.recording !== recording);
  const unnamed = isNew ? (await youtube.allFilms()).filter(({ id }) => !ids.includes(id)) : [];
  const pages = new Map();
  for (const film of films) if (film.upload?.old?.length > 0) pages.set(film.name, await readPages(film, fetch));
  return { videos, playlists, pages, unnamed };
}
