# AI Skip for YouTube Music

A Firefox add-on that keeps AI-generated music out of YouTube Music by skipping, marking or hiding tracks whose artists are known to be AI.

## Music

**Track**:
The song currently shown in YouTube Music's player bar, identified by its title and artists.
_Avoid_: song, video, item

**Artist**:
A name credited on a track, with a YouTube channel ID when the page links one.
_Avoid_: channel, author

**Queue**:
The tracks YouTube Music will play next, in play order ("Up next").
_Avoid_: playlist, up-next list

**Row**:
A track shown anywhere other than the player bar (playlist, search result, queue, home card) that can be marked before it plays.
_Avoid_: card, list item

**Video**:
A YouTube video open on youtube.com's watch page, or a short.
_Avoid_: clip, track (reserved for YouTube Music)

## Lists

**Entry**:
One artist on the user's blocklist or allowlist: a name and, when known, a channel ID.
_Avoid_: rule, record

**Blocklist**:
Artists the user chose to always skip.
_Avoid_: blacklist, ban list

**Allowlist**:
Artists the user chose never to skip; it wins over every other reason.
_Avoid_: whitelist, exceptions

**Source**:
A community-maintained list of AI artist channel IDs that the add-on downloads daily.
_Avoid_: feed, community list, blocklist (reserved for the user's own)

**Switch**:
The user's on/off choice for one setting or one source.
_Avoid_: toggle, flag

## Deciding

**AI label**:
YouTube's own marker that a track is AI-generated, shown near the player once the track plays.
_Avoid_: badge (reserved for the add-on's own row marks)

**Verdict**:
The decision about a track: skip it (with a reason and the artist responsible) or let it play.
_Avoid_: result, judgement, status

**Culprit**:
The artist whose listing caused a skip verdict.
_Avoid_: offender, match

**Mark**:
The badge the add-on puts on a row whose artists would be skipped: "AI" or "BLOCKED".
_Avoid_: tag, label (reserved for YouTube's AI label)

## Playing

**Hold**:
Keeping a newly loaded track paused, for a bounded time, until its verdict is known.
_Avoid_: mute, delay, freeze

**Skip**:
Pressing YouTube Music's Next button because the current track has a skip verdict.
_Avoid_: block, remove

**Jump**:
Several Next presses in a row that carry playback over a run of AI tracks in the queue to the first clean track after them.
_Avoid_: pre-skip, multi-skip

**Landing**:
The track a jump is expected to end on; a jump that ends elsewhere is a miss.
_Avoid_: target, destination

**Loop guard**:
The rule that stops playback instead of skipping when too many tracks were skipped in a short time.
_Avoid_: circuit breaker, skip limit

**History**:
The most recent skips, each with its track, reason and culprit, so the user can undo one.
_Avoid_: log, skip log

**Status dot**:
The add-on's small on-page indicator showing what it read and decided.
_Avoid_: chip, overlay, debug box

**Banner**:
The add-on's notice over a paused AI video, offering to play it anyway or allow the artist.
_Avoid_: popup, overlay, toast
