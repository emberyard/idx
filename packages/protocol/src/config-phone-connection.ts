/**
 * Ticket 1899 (package A): the iPhone app's connection, sending, drafts and saved chats. Numbers and words only.
 * Browser-safe: no node built-ins.
 */
export const PHONE_CONNECTION = {
  /** Coming back and moving between addresses (RFC 8305: start the next address a moment after the last, the first to finish wins). */
  race: {
    /** The next address starts this long after the one before it, or at once when that one failed. */
    staggerMs: 250,
    /** Addresses being tried at the same time. The Mac takes 4 connections per phone, and a frozen old one may still hold a place. */
    maxAtOnce: 3,
    /** Waking up: the socket in use must answer a ping this fast. */
    wakePingMs: 800,
    /** Waking up: new sockets open this long after the ping was sent, so a socket that is alive (it answers sooner) costs nothing. */
    wakeHeadStartMs: 150,
    /** A second wake signal this soon after a round started leaves that round alone. */
    roundKeepMs: 1000,
    /** One address only: how long it gets before a new try (the system's own wait is a minute or more). */
    soloTryMs: 10_000,
    /** On an address that is not the best one after a race: look for the better one this soon. */
    betterSoonMs: 5000,
    /** "Is this phone still paired": every address is asked at once and gets this long (inside `PHONE_REMOTE.app.probeMs`). */
    probeEachMs: 2000,
  },
  sending: {
    /** Waits before a message that did not get through is tried again while connected; the last one repeats. A reconnect tries at once. */
    retryMs: [1000, 2000, 4000, 8000, 16_000] as readonly number[],
    /** A message the Mac took stays on the screen until its own row arrives, at most this long. */
    sentLingerMs: 15_000,
    /** A picture put on the Mac earlier than this is put there again before its message goes (the Mac keeps an unused one 15 minutes). */
    pictureFreshMs: 10 * 60_000,
    copy: {
      full: (n: number): string => `${n} messages are already waiting to send. This one stays here until some have gone.`,
      notKept: 'This iPhone could not save the message. It stays here; send it again when the Mac is back.',
      pictureNotKept: 'This iPhone could not save a picture. Nothing was sent.',
      /** On a row that did not send: the message leaves the line and is put in the chat's box. */
      toBox: 'Move to box',
      pictureGone: 'A picture is no longer on this iPhone. Remove the message, then add the picture again.',
      /** Ticket 1920: a waiting message older than `SEND_LATENCY.resendAheadMs` waits for a tap. */
      tooOld: 'It waited too long to send by itself.',
      mayBeOnMac: 'Your Mac may already have it.',
      send: 'Send',
      /** Ticket 1920: an Allow or Deny that never reached the Mac. */
      answerTooOld: 'Your answer waited too long, so it was not given. Answer again.',
      answerChanged: 'The request changed, so your answer was not given. Answer again.',
      /** Ticket 2010: a Later or Archive that waited too long. It may or may not have reached the Mac. */
      tidyTooOld: 'Your Mac was away too long. Check that chat.',
    },
  },
  drafts: {
    saveMs: 300,
    /** Drafts kept, newest first. */
    max: 100,
    /** The key of the New chat draft; every other key is a chat id. */
    newChatKey: 'new',
  },
  savedChats: {
    /** The chats opened last, and how many of their newest rows. */
    max: 40,
    /** Ticket 2013: waiting and unread chats saved ahead of being opened, at most. */
    ahead: 10,
    rows: 80,
    /** The copy is written this long after the rows arrived. */
    saveAfterMs: 500,
    /** Longest tool output or input kept in a saved copy (the refresh brings the whole one), and the most one saved chat may weigh. */
    toolChars: 2000,
    maxChars: 400_000,
  },
} as const;
