"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {normalizeSession, filterSessions, SessionTracker, isPrivateAddress, applyUserMap, initials} = require("../lib/sessions");

// Sample sessions for testing
const episode = {
  Id: "s1",
  UserId: "u1",
  UserName: "alice",
  DeviceName: "Living Room TV",
  Client: "Jellyfin Android TV",
  RemoteEndPoint: "192.168.1.20",
  PlayState: {PositionTicks: 600000000, IsPaused: false},
  NowPlayingItem: {Id: "e1", Type: "Episode", Name: "Pilot", SeriesName: "Show", SeriesId: "sr1", ParentIndexNumber: 1, IndexNumber: 3, RunTimeTicks: 12000000000}
};
const song = {
  Id: "s2",
  UserId: "u2",
  UserName: "bob",
  DeviceName: "iPhone",
  Client: "Swiftfin",
  RemoteEndPoint: "8.8.8.8",
  PlayState: {PositionTicks: 0, IsPaused: true},
  NowPlayingItem: {Id: "a1", Type: "Audio", Name: "Song", Artists: ["Artist"], Album: "Album", AlbumId: "al1", RunTimeTicks: 1800000000}
};
const movie = {
  Id: "s3",
  UserId: "u3",
  UserName: "carol",
  DeviceName: "Chrome",
  Client: "Jellyfin Web",
  RemoteEndPoint: "10.0.0.5",
  PlayState: {PositionTicks: 3000000000, IsPaused: false, PlayMethod: "Transcode"},
  NowPlayingItem: {Id: "m1", Type: "Movie", Name: "Film", ProductionYear: 1999, ImageTags: {Primary: "tag"}, RunTimeTicks: 60000000000}
};

test("ignores sessions without NowPlayingItem", () => assert.equal(normalizeSession({Id: "x"}), null));

test("normalizes an episode - playing, local", () => {
  const session = normalizeSession(episode);
  assert.equal(session.kind, "series");
  assert.equal(session.title, "Show");
  assert.equal(session.subtitle, "S1 • E3: Pilot");
  assert.equal(session.artist, "");
  assert.equal(session.album, "");
  assert.equal(session.state, "playing");
  assert.equal(session.transcoding, false);
  assert.equal(session.positionSeconds, 60);
  assert.equal(session.durationSeconds, 1200);
  assert.equal(session.isRemote, false);
  assert.equal(session.deviceKind, "tv");
  assert.equal(session.posterPath, "/Items/sr1/Images/Primary");
});

test("normalizes a movie - playing, local", () => {
  const session = normalizeSession(movie);
  assert.equal(session.kind, "movie");
  assert.equal(session.title, "Film");
  assert.equal(session.subtitle, "1999");
  assert.equal(session.artist, "");
  assert.equal(session.album, "");
  assert.equal(session.state, "playing");
  assert.equal(session.transcoding, true);
  assert.equal(session.positionSeconds, 300);
  assert.equal(session.durationSeconds, 6000);
  assert.equal(session.isRemote, false);
  assert.equal(session.deviceKind, "browser");
  assert.equal(session.posterPath, "/Items/m1/Images/Primary");
});

test("normalizes a song - paused, remote", () => {
  const session = normalizeSession(song);
  assert.equal(session.kind, "music");
  assert.equal(session.title, "Song");
  assert.equal(session.subtitle, "");
  assert.equal(session.artist, "Artist");
  assert.equal(session.album, "Album");
  assert.equal(session.state, "paused");
  assert.equal(session.transcoding, false);
  assert.equal(session.positionSeconds, 0);
  assert.equal(session.durationSeconds, 180);
  assert.equal(session.isRemote, true);
  assert.equal(session.deviceKind, "phone");
  assert.equal(session.posterPath, "/Items/al1/Images/Primary");
});

test("private address detection", () => {
  for (const addr of ["10.0.0.1", "172.16.5.5", "192.168.0.9", "127.0.0.1", "::1", "::ffff:192.168.1.2"]) {
    assert.equal(isPrivateAddress(addr), true, addr);
  }
  for (const addr of ["8.8.8.8", "172.32.0.1", "192.162.2.5", "2001:4860:4860::8888"]) {
    assert.equal(isPrivateAddress(addr), false, addr);
  }
});

test("filters by media type, user, location", () => {
  const all = [normalizeSession(episode), normalizeSession(song)];
  const base = {playbackLocation: "all", mediaTypes: [], users: [], mediaTypeFilterMode: "allow", userFilterMode: "allow"};
  assert.equal(filterSessions(all, base).length, 2);
  assert.deepEqual(filterSessions(all, {...base, mediaTypes: ["music"]}).map((session) => session.userName), ["bob"]);
  assert.deepEqual(filterSessions(all, {...base, mediaTypes: ["music"], mediaTypeFilterMode: "block"}).map((session) => session.userName), ["alice"]);
  assert.deepEqual(filterSessions(all, {...base, users: ["ALICE"]}).map((session) => session.userName), ["alice"]);
  assert.deepEqual(filterSessions(all, {...base, users: ["alice"], userFilterMode: "block"}).map((session) => session.userName), ["bob"]);
  assert.deepEqual(filterSessions(all, {...base, playbackLocation: "remote"}).map((session) => session.userName), ["bob"]);
  assert.deepEqual(filterSessions(all, {...base, playbackLocation: "local"}).map((session) => session.userName), ["alice"]);
});

test("user mapping", () => {
  const [mapping] = applyUserMap([normalizeSession(episode)], {alice: "Alice W."});
  assert.equal(mapping.displayName, "Alice W.");
});

test("initials use two letters with a separator, otherwise one", () => {
  assert.equal(initials("john smith"), "JS");
  assert.equal(initials("mary-jane_van+dyke"), "MD");
  assert.equal(initials("alice"), "A");
  assert.equal(initials(""), "?");
});

test("tracker orders playing, paused, stopped and keeps order stable", () => {
  const tracker = new SessionTracker(10);
  const make = (id, state) => ({id, state});
  tracker.update([make("a", "playing"), make("b", "playing"), make("c", "playing")], 0);
  const out = tracker.update([make("c", "playing"), make("b", "paused"), make("a", "playing")], 1000);
  assert.deepEqual(out.map((session) => session.id), ["a", "c", "b"]);
  const gone = tracker.update([make("c", "playing"), make("b", "paused")], 2000);
  assert.deepEqual(gone.map((session) => session.id), ["c", "b", "a"]);
});

test("tracker shows stopped sessions temporarily, with active sessions", () => {
  const tracker = new SessionTracker(10);
  const session = normalizeSession(episode);
  assert.equal(tracker.update([session], 0).length, 1);
  const current = tracker.update([], 1000);
  assert.equal(current.length, 1);
  assert.equal(current[0].state, "stopped");
  assert.equal(tracker.update([], 5000).length, 1);
  assert.equal(tracker.update([], 12000).length, 0);
});

test("tracker reports when the next stopped session expires", () => {
  const tracker = new SessionTracker(10);
  assert.equal(tracker.nextExpiryMs(0), null);
  tracker.update([{id: "a", state: "playing"}], 0);
  assert.equal(tracker.nextExpiryMs(0), null);
  tracker.update([], 1000);
  assert.equal(tracker.nextExpiryMs(4000), 7000);
  assert.equal(tracker.nextExpiryMs(20000), 0);
  assert.deepEqual(tracker.update([], 11000), []);
  assert.equal(tracker.nextExpiryMs(11000), null);
});

test("normalizeSession parses LastPausedDate only when paused", () => {
  const pausedWithDate = {...song, LastPausedDate: "2026-12-25T12:00:00.000Z"};
  assert.equal(normalizeSession(pausedWithDate).pausedAt, Date.parse("2026-12-25T12:00:00.000Z"));
  assert.equal(normalizeSession(song).pausedAt, null);
  assert.equal(normalizeSession({...song, LastPausedDate: "not-a-date"}).pausedAt, null);
  assert.equal(normalizeSession({...episode, LastPausedDate: "2026-12-25T12:00:00.000Z"}).pausedAt, null);
});

test("tracker keeps paused sessions visible when showPausedStreams is true", () => {
  const tracker = new SessionTracker(10, {showPausedStreams: true, pausedDisplaySeconds: 0});
  assert.equal(tracker.update([{id: "a", state: "playing"}], 0).length, 1);
  assert.equal(tracker.update([{id: "a", state: "paused"}], 1000).length, 1);
  assert.equal(tracker.update([{id: "a", state: "paused"}], 60000).length, 1);
  assert.equal(tracker.nextExpiryMs(60000), null);
});

test("tracker hides paused sessions after pausedDisplaySeconds when showPausedStreams is false", () => {
  const tracker = new SessionTracker(10, {showPausedStreams: false, pausedDisplaySeconds: 10});
  assert.equal(tracker.update([{id: "a", state: "playing"}], 0).length, 1);
  assert.equal(tracker.update([{id: "a", state: "paused"}], 1000).length, 1);
  assert.equal(tracker.nextExpiryMs(4000), 7000);
  assert.equal(tracker.update([{id: "a", state: "paused"}], 10999).length, 1);
  assert.deepEqual(tracker.update([{id: "a", state: "paused"}], 11000), []);
  assert.equal(tracker.nextExpiryMs(11000), null);
  // Stays hidden on subsequent updates while still paused, and does not reappear as stopped if ended.
  assert.deepEqual(tracker.update([{id: "a", state: "paused"}], 15000), []);
  assert.deepEqual(tracker.update([], 20000), []);
  // Resuming resets pause tracking for future pauses.
  assert.equal(tracker.update([{id: "a", state: "playing"}], 25000).length, 1);
  assert.equal(tracker.update([{id: "a", state: "paused"}], 30000).length, 1);
  assert.equal(tracker.nextExpiryMs(32000), 8000);
});

test("tracker hides paused sessions immediately when showPausedStreams is false and pausedDisplaySeconds is 0", () => {
  const tracker = new SessionTracker(10, {showPausedStreams: false, pausedDisplaySeconds: 0});
  assert.equal(tracker.update([{id: "a", state: "playing"}], 0).length, 1);
  assert.deepEqual(tracker.update([{id: "a", state: "paused"}], 1000), []);
  assert.equal(tracker.nextExpiryMs(1000), null);
  assert.deepEqual(tracker.update([], 2000), []);
});

test("tracker uses LastPausedDate on first sight and local time on state transitions", () => {
  const makeTracker = () => new SessionTracker(10, {showPausedStreams: false, pausedDisplaySeconds: 10});

  // Already paused for 15s on first sight -> immediately hidden.
  assert.deepEqual(makeTracker().update([{id: "old", state: "paused", pausedAt: 5000}], 20000), []);

  // Already paused for 3s on first sight -> visible for remaining 7s.
  const recent = makeTracker();
  assert.equal(recent.update([{id: "recent", state: "paused", pausedAt: 17000}], 20000).length, 1);
  assert.equal(recent.nextExpiryMs(20000), 7000);
  assert.deepEqual(recent.update([{id: "recent", state: "paused", pausedAt: 17000}], 27000), []);

  // Future LastPausedDate (clock skew) is clamped to now.
  const skew = makeTracker();
  assert.equal(skew.update([{id: "skew", state: "paused", pausedAt: 999999}], 30000).length, 1);
  assert.equal(skew.nextExpiryMs(30000), 10000);

  // Transition from playing to paused tracks locally from now, ignoring stale LastPausedDate.
  const live = makeTracker();
  assert.equal(live.update([{id: "live", state: "playing"}], 40000).length, 1);
  assert.equal(live.update([{id: "live", state: "paused", pausedAt: 1000}], 50000).length, 1);
  assert.equal(live.nextExpiryMs(50000), 10000);
});

test("tracker nextExpiryMs returns earliest expiry across paused and stopped sessions", () => {
  const tracker = new SessionTracker(10, {showPausedStreams: false, pausedDisplaySeconds: 10});
  tracker.update([{id: "a", state: "playing"}, {id: "b", state: "playing"}], 0);
  // Pause "a" at t=1000 (expires at 11000) and stop "b" at t=3000 (expires at 13000).
  tracker.update([{id: "a", state: "paused"}, {id: "b", state: "playing"}], 1000);
  tracker.update([{id: "a", state: "paused"}], 3000);
  assert.equal(tracker.nextExpiryMs(5000), 6000);
  // After "a" expires at 11000, "b" still has 2000ms left.
  const remaining = tracker.update([{id: "a", state: "paused"}], 11000);
  assert.deepEqual(remaining.map((session) => [session.id, session.state]), [["b", "stopped"]]);
  assert.equal(tracker.nextExpiryMs(11000), 2000);
});
