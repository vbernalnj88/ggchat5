/**
 * Chat Archiver - content script for gooning.games (and similar chat sites)
 *
 * Injected into the page to parse the live chat DOM and POST it to the local
 * sync server.
 *
 * NOTE (Dec 2026): gooning.games changed its chat markup. Messages are now:
 *   <div data-message-id="...">            <- one per message (stable hook)
 *     <button aria-label="View NAME profile"><img .../></button>  <- sender
 *     <span class="min-w-0 truncate">NAME</span>                  <- sender name
 *     <span class="tabular-nums">9:27 PM</span>                   <- time
 *     <p data-msg-body="true">TEXT</p>  OR  <div data-msg-body="true"> (question cards)
 *     <button title="Jump to message"> reply preview (optional)
 *   </div>
 * System events use ids like "sys-follow-wb-..." and have no data-msg-body.
 * Continuation messages (same sender, no header) are indented with .pl-10.
 * The old class-based selectors (.chat-message etc.) matched nothing, which is
 * why syncs reported "Successfully synced 0 messages!".
 */

(() => {
  if (window.__chatArchiverLoaded) return;
  window.__chatArchiverLoaded = true;

  const SYNC_ENDPOINT = 'http://localhost:7337/sync';
  const POLL_INTERVAL_MS = 5000;

  // ---------------------------------------------------------------- parsing

  function extractBodyText(bodyEl) {
    // Question cards wrap the text in an inner <p> after a "?" / "Question"
    // badge; prefer the inner paragraph so the badge label isn't duplicated.
    const p = bodyEl.querySelector('p');
    if (p && p.textContent.trim()) return p.textContent.trim();
    return bodyEl.textContent.trim();
  }

  function extractReply(el) {
    const replyBtn = el.querySelector('[title="Jump to message"]');
    if (!replyBtn) return null;
    const authorEl = replyBtn.querySelector('.font-semibold');
    const spans = [...replyBtn.querySelectorAll('span')]
      .map((s) => s.textContent.trim())
      .filter(Boolean);
    const text = spans.length ? spans[spans.length - 1] : '';
    const author = authorEl ? authorEl.textContent.trim().replace(/^@/, '') : null;
    return { author, text };
  }

  function parseChatMessages(root) {
    // root may be a Document, or an Element to scope the search
    const scope = root && root.querySelectorAll ? root : document;
    const messages = [];
    let lastUser = null;

    const containers = scope.querySelectorAll('[data-message-id]');
    for (const el of containers) {
      const messageId = el.getAttribute('data-message-id') || '';
      const bodyEl = el.querySelector('[data-msg-body]');
      const text = bodyEl ? extractBodyText(bodyEl) : '';
      if (!text) continue; // empty placeholder divs

      let isSystem = /^sys-/.test(messageId);
      let username = null;
      let timestamp = null;

      // Primary sender source: the avatar button's aria-label
      const avatarBtn = el.querySelector('button[aria-label^="View "]');
      if (avatarBtn) {
        const m = avatarBtn.getAttribute('aria-label').match(/^View (.+) profile$/);
        if (m) username = m[1];
      }

      // Fallback: the truncated display-name span in the header row
      if (!username) {
        const nameSpan = el.querySelector('span.truncate');
        if (nameSpan && nameSpan !== bodyEl && !(bodyEl && bodyEl.contains(nameSpan))) {
          username = nameSpan.textContent.trim();
        }
      }

      const timeEl = el.querySelector('.tabular-nums');
      if (timeEl) timestamp = timeEl.textContent.trim();

      const reply = extractReply(el);

      if (!username && !isSystem) {
        if (el.querySelector('.pl-10')) {
          // Continuation bubble from the previous sender (no header rendered)
          username = lastUser;
        } else {
          isSystem = true; // unknown banner style -> treat as system
        }
      }
      if (username) lastUser = username;

      messages.push({ id: messageId, username, text, timestamp, isSystem, reply });
    }

    return messages;
  }

  // expose for debugging from the console
  window.__chatArchiverParse = parseChatMessages;

  // ------------------------------------------------------------ session id

  function getSessionId() {
    const m = location.pathname.match(/\/(?:play|room|chat)(?:\/[a-zA-Z0-9_-]+)*?\/([0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})/);
    if (m) return m[1];
    return location.pathname.replace(/[^a-zA-Z0-9]+/g, '_').slice(-64) || 'default';
  }

  // ---------------------------------------------------------------- syncing

  async function syncNow() {
    const messages = parseChatMessages(document);
    console.log('[Chat Archiver] Found message elements:', messages.length);
    console.log('[Chat Archiver] Parsed messages:', messages);

    if (messages.length === 0) {
      console.warn('[Chat Archiver] No messages parsed! Check selectors.');
      return { success: true, messageCount: 0, userCount: 0 };
    }

    const payload = {
      sessionId: getSessionId(),
      url: location.href,
      syncedAt: new Date().toISOString(),
      messages,
    };

    try {
      const res = await fetch(SYNC_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      const result = { success: res.ok, messageCount: messages.length, userCount: data.userCount, ...data };
      console.log('[Chat Archiver] Sync complete:', result);
      return result;
    } catch (err) {
      console.error('[Chat Archiver] Sync failed:', err);
      return { success: false, error: String(err) };
    }
  }

  window.__chatArchiverSync = syncNow;

  // -------------------------------------------------------------- lifecycle

  console.log('[Chat Archiver] Initializing...');
  console.log('[Chat Archiver] Session ID:', getSessionId());
  console.log('[Chat Archiver] Chat container found:', !!document.querySelector('[data-message-id]'));

  setInterval(syncNow, POLL_INTERVAL_MS);
  syncNow();
})();
