// DSH browser module. The host owns the viewer and all credentials. Only the
// currently displayed conversation may open a tab or forward physical input.
window.__ModuleLoader__.load({
  id: '@local/visible-terminal-bridge',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react');
    const { Button, Input, IconApiOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives/client');
    const id = '@local/visible-terminal-bridge';
    const prefix = '\x1d';
    const palette = ['#000000', '#cd3131', '#0dbc79', '#e5ba25', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
      '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff'];
    function color(value, fallback) {
      if (typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) return value;
      if (!Number.isInteger(value) || value < 0 || value > 255) return fallback;
      if (value < 16) return palette[value];
      const i = value - 16, level = n => n ? 55 + 40 * n : 0;
      const rgb = i < 216 ? [Math.floor(i / 36), Math.floor(i / 6) % 6, i % 6].map(level) : Array(3).fill(8 + (i - 216) * 10);
      return 'rgb(' + rgb.join(',') + ')';
    }

    // Paint the already parsed and masked VTB cell grid. No terminal escape
    // parser or markup sink runs in the browser. Concealed cells stay blank.
    function span(run, key) {
      const styles = run.styles ?? [];
      const fg = color(run.fg, 'var(--dsw-alias-label-primary)');
      const bg = color(run.bg, 'var(--dsw-alias-bg-base)');
      const reverse = styles.includes('inverse');
      const decorations = ['underline', 'overline'].filter(s => styles.includes(s));
      if (styles.includes('strikethrough')) decorations.push('line-through');
      const width = run.cells.length * run.width;
      return h('span', { key, style: {
        display: 'inline-block', verticalAlign: 'top', width: width + 'ch', overflow: 'hidden',
        color: reverse ? bg : fg, backgroundColor: reverse ? fg : bg,
        fontWeight: styles.includes('bold') ? 700 : undefined,
        fontStyle: styles.includes('italic') ? 'italic' : undefined,
        opacity: styles.includes('dim') ? 0.65 : undefined,
        textDecorationLine: decorations.join(' ') || undefined,
        animation: styles.includes('blink') ? 'vtb-blink 1s step-end infinite' : undefined,
      } }, styles.includes('invisible') ? ' '.repeat(width) : run.cells.map(cell => cell || ' ').join(''));
    }

    function grid(frame, height) {
      const rowStyle = { height, lineHeight: height + 'px' };
      const rows = frame.rows.map((text, row) => h('div', { key: row, style: rowStyle },
        frame.grid?.[row]?.runs.map(span) ?? text));
      const cursor = frame.cursor;
      if (cursor?.visible && cursor.row < rows.length && cursor.col < frame.cols) {
        rows.push(h('span', { key: 'cursor', 'aria-hidden': true, className: 'vtb-cursor',
          style: { left: cursor.col + 'ch', top: cursor.row * height, height } }));
      }
      return rows;
    }

    const cursorKeys = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' };
    const numericKeys = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19,
      F9: 20, F10: 21, F11: 23, F12: 24 };
    const keypad = { NumpadEnter: 'M', NumpadDecimal: 'n', NumpadAdd: 'k', NumpadSubtract: 'm',
      NumpadMultiply: 'j', NumpadDivide: 'o' };
    function keyText(event, modes) {
      const { key, code, metaKey, ctrlKey, altKey, shiftKey } = event;
      if (metaKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.getModifierState?.('AltGraph') && [...key].length === 1) return key;
      if (ctrlKey && (key.toLowerCase() === 'v' || shiftKey && key.toLowerCase() === 'c') ||
          shiftKey && key === 'Insert') return;
      const modifier = 1 + Number(shiftKey) + 2 * Number(altKey) + 4 * Number(ctrlKey);
      if (modes?.applicationKeypad && modifier === 1 && code.startsWith('Numpad')) {
        const suffix = keypad[code] ?? (/^Numpad\d$/.test(code) ? String.fromCharCode(112 + Number(code.at(-1))) : '');
        if (suffix) return '\x1bO' + suffix;
      }
      const fn = /^F[1-4]$/.test(key);
      if (fn || Object.hasOwn(cursorKeys, key)) {
        const suffix = fn ? 'PQRS'[Number(key[1]) - 1] : cursorKeys[key];
        return (modifier !== 1 ? '\x1b[1;' + modifier : fn || modes?.applicationCursorKeys ? '\x1bO' : '\x1b[') + suffix;
      }
      if (Object.hasOwn(numericKeys, key)) return '\x1b[' + numericKeys[key] + (modifier === 1 ? '' : ';' + modifier) + '~';
      let text;
      if (key === 'Enter') text = '\r';
      else if (key === 'Backspace') text = ctrlKey ? '\x08' : '\x7f';
      else if (key === 'Escape') text = '\x1b';
      else if (key === 'Tab') text = shiftKey ? '\x1b[Z' : '\t';
      else if (ctrlKey && key === ' ') text = '\0';
      else if (ctrlKey && code === 'BracketRight') text = prefix;
      else if (ctrlKey && /^[a-z@[\\\]^_]$/i.test(key)) text = String.fromCharCode(key.toUpperCase().charCodeAt(0) & 31);
      else if (!ctrlKey && [...key].length === 1) text = key;
      return text === undefined ? undefined : (altKey ? '\x1b' : '') + text;
    }

    function apply(ctx) {
      if (ctx.connection.isLoopback !== true) return;
      const sidebar = ctx.sidebarRight;
      const label = (en, zh) => ctx.locale.getSnapshot().active === 'zh' ? zh : en;
      const connectTitle = () => label('Connect to VTB', '连接 VTB 终端');
      let foreground;
      async function rpc(method, request, signal) {
        const result = await ctx.connection.rpc.call('/vtb', method, request, signal);
        if (!result.ok) throw Error('VTB request failed');
        return result.value;
      }
      const panelFor = (agentId, tab) => sidebar.tabDomain.occurrence(agentId, tab).navigation.getSnapshot().params;
      const closing = new Set(), floating = new Set();
      function reconcile(agentId, panels) {
        const existing = new Map();
        for (const tab of sidebar.tabsIn(agentId)) {
          if (tab.kind !== 'vtb') continue;
          const previous = panelFor(agentId, tab);
          const panelId = previous?.panelId;
          if (!panelId) continue; // A new-tab connection form has no viewer yet.
          if (panels.some(panel => panel.panelId === panelId)) existing.set(panelId, previous);
          else {
            closing.add(panelId);
            try { sidebar.closeIn(agentId, tab.id); }
            finally { closing.delete(panelId); }
          }
        }
        for (const panel of panels) {
          const previous = existing.get(panel.panelId);
          // DSH reuses a content key and updates its navigation params. Only
          // an explicit attach advances reveal. Heartbeats never select a tab.
          if (closing.has(panel.panelId) || previous && (panel.reveal ?? 0) <= (previous.reveal ?? 0)) continue;
          sidebar.openContent('vtb', panel, { key: panel.panelId,
            destination: floating.has(panel.panelId) ? 'float' : 'sidebar' });
        }
      }

      function watch(agentId) {
        const controller = new AbortController();
        const { signal } = controller;
        foreground = signal;
        let after, retry;
        async function poll() {
          while (!signal.aborted) {
            try {
              const state = await rpc('watch', { agentId, after }, signal);
              if (signal.aborted || sidebar.mounted.getSnapshot() !== agentId) return;
              reconcile(agentId, state.panels);
              after = state.revision;
            } catch {
              // The foreground session can precede its Agent or sidebar store.
              if (!signal.aborted) retry = setTimeout(poll, 1500);
              return;
            }
          }
        }
        void poll();
        return () => { controller.abort(); clearTimeout(retry); };
      }

      // Use a normal DSH guide page. Keep the UUID only in the visible input
      // until the user explicitly requests an existing, authorized session.
      function Connect({ agentId, tab }) {
        const field = useRef(null);
        const pending = useRef(false);
        const [state, setState] = useState('idle');
        const busy = state === 'opening';
        const invalid = state === 'invalid';
        const prompt = label('VTB session UUID', 'VTB 会话 UUID');
        async function open(event, readOnly = false) {
          const node = field.current;
          if (!event.isTrusted || pending.current || !node || !tab.visible || tab.signal.aborted ||
              foreground?.aborted !== false || sidebar.mounted.getSnapshot() !== agentId) return;
          const session = node.value.trim().toLowerCase();
          if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(session)) {
            setState('invalid');
            node.focus();
            return;
          }
          pending.current = true;
          setState('opening');
          const chat = foreground;
          const request = new AbortController();
          const cancel = () => request.abort();
          // Revealing the viewer can hide this form before the reply arrives.
          // Cancel on actual tab closure or chat switch, not on a rerender.
          chat.addEventListener('abort', cancel, { once: true });
          tab.signal.addEventListener('abort', cancel, { once: true });
          try {
            const result = await rpc('open', readOnly ? { agentId, session, readOnly: true } : { agentId, session }, request.signal);
            if (request.signal.aborted) return;
            if (result?.session !== session || !result.panelId || (result.readOnly ?? false) !== readOnly) {
              throw Error('Unexpected panel');
            }
            node.value = '';
            // The existing roster subscription opens or reveals the panel.
            // Close only this form, never a viewer or an unrelated tab.
            tab.actions.close();
          } catch {
            if (!request.signal.aborted) {
              setState('unavailable');
              if (node.isConnected) node.focus();
            }
          } finally {
            chat.removeEventListener('abort', cancel);
            tab.signal.removeEventListener('abort', cancel);
            pending.current = false;
          }
        }
        return h('section', { 'data-vtb-connect': true, 'aria-label': connectTitle() },
          h('div', { className: 'vtb-connect-inner' },
            h(IconApiOutlineRegular, { size: 28, 'aria-hidden': true }),
            h('h3', null, connectTitle()),
            h('p', null, label('Enter the full UUID of a VTB session you can access.', '请输入已获授权的 VTB 会话完整 UUID。')),
            h(Input, { ref: field, autoFocus: true, autoComplete: 'off', spellCheck: false, autoCapitalize: 'off',
              readOnly: busy, placeholder: prompt, 'aria-label': prompt, 'aria-invalid': invalid,
              onChange: () => setState('idle') }),
            (invalid || state === 'unavailable') && h('p', { role: 'alert' }, invalid
              ? label('Use the full UUID, including all four hyphens.', '请输入完整 UUID，包含四个连字符。')
              : label('Check the UUID, access and open tabs. Detach before changing modes. You can also use vtbtui.',
                '请检查会话 UUID、授权和现有标签。切换模式前先分离，也可用 vtbtui 接回。')),
            h('div', { className: 'vtb-connect-actions' },
              h(Button, { variant: 'outline', size: 'md', disabled: busy, onClick: event => open(event, true) },
                label('View only', '只读查看')),
              h(Button, { variant: 'primary', size: 'md', disabled: busy, onClick: event => open(event) },
                busy ? label('Opening…', '正在打开…') : label('Open', '打开')))));
      }

      function Terminal({ agentId, panel, theme, close }) {
        const { panelId, session } = panel;
        const screen = useRef(null);
        const content = useRef(null);
        const link = useRef(null);
        const [frame, setFrame] = useState(null);
        const [ready, setReady] = useState(false);
        const [error, setError] = useState('');
        const [notice, setNotice] = useState('');
        const [attempt, setAttempt] = useState(0);
        const fontSize = theme.fontSizes.terminal;
        const height = Math.ceil(fontSize * 1.35);
        const font = [theme.fontFamilies.terminal, 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'].filter(Boolean).join(', ');

        useEffect(() => {
          const controller = new AbortController();
          const { signal } = controller;
          const call = (method, data) => rpc(method, { agentId, panelId, ...data }, signal);
          function fail(message) {
            if (signal.aborted) return;
            controller.abort();
            setReady(false);
            setFrame(null);
            setError(message);
          }
          const state = { call, signal, fail, pending: Promise.resolve(), count: 0 };
          link.current = state;
          setError('');
          setNotice('');
          call('frame', {}).then(first => {
            if (signal.aborted) return;
            if (first.session !== session || !first.rows?.length || !Number.isSafeInteger(first.nextSequence)) throw Error();
            state.sequence = first.nextSequence;
            setFrame(first);
          }).catch(() => fail(label('Terminal unavailable. Check the tab or reconnect with vtbtui.',
            '终端不可用，请检查标签页或用 vtbtui 接回。')));
          return () => { controller.abort(); link.current = null; };
        }, [agentId, panelId, session, attempt]);

        const firstRevision = !ready ? frame?.revision : undefined;
        useEffect(() => {
          if (firstRevision === undefined) return;
          const { call, signal, fail } = link.current;
          const node = screen.current;
          const win = node.ownerDocument.defaultView;
          let paint;
          async function follow() {
            if (signal.aborted) return;
            if (!node.clientWidth || !node.clientHeight || node.ownerDocument.hidden) {
              paint = win.requestAnimationFrame(follow);
              return;
            }
            try {
              let after = firstRevision;
              await call('ready', { revision: after });
              if (signal.aborted) return;
              setReady(true);
              while (!signal.aborted) {
                const update = await call('frame', { after });
                if (signal.aborted) return;
                if (update.rows) {
                  if (update.session !== session) throw Error();
                  after = update.revision;
                  setFrame(update);
                }
              }
            } catch { fail(label('Terminal connection interrupted. Check the screen before continuing.',
              '终端连接已中断。重新连接后请先检查屏幕。')); }
          }
          // Wait until React committed the grid and the visible tab had a paint.
          paint = win.requestAnimationFrame(() => { paint = win.requestAnimationFrame(follow); });
          return () => win.cancelAnimationFrame(paint);
        }, [firstRevision, session]);

        useEffect(() => {
          if (!ready || panel.readOnly) return;
          const node = screen.current;
          const { call, signal } = link.current;
          const win = node.ownerDocument.defaultView;
          let timer, last;
          const fit = () => {
            const width = content.current?.getBoundingClientRect().width / frame.cols;
            if (!width || !node.clientWidth || !node.clientHeight) return;
            const cols = Math.max(20, Math.min(240, Math.floor(node.clientWidth / width)));
            const rows = Math.max(6, Math.min(100, Math.floor(node.clientHeight / height)));
            const key = cols + 'x' + rows;
            if (key === last || cols === frame.cols && rows === frame.rows.length) return;
            last = key;
            call('resize', { cols, rows }).catch(() => {
              if (!signal.aborted) setNotice(label('Resize unavailable. Scroll to view the full screen.',
                '无法调整终端大小，请滚动查看完整屏幕。'));
            });
          };
          const observer = new win.ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(fit, 150); });
          observer.observe(node);
          return () => { observer.disconnect(); clearTimeout(timer); };
        }, [ready, panel.readOnly, frame?.cols, frame?.rows.length, font, height]);

        const control = frame?.control;
        const masked = frame?.private && !control?.mine;
        const writable = ready && !masked && !frame?.readOnly && !panel.readOnly;
        function send(text) {
          const state = link.current;
          if (!writable || !state || state.signal.aborted || !text) return;
          const generation = control.generation;
          if (state.count >= 128) return state.fail(label('Input paused. Check the screen before continuing.',
            '输入已暂停。继续操作前请先检查屏幕。'));
          state.count++;
          state.pending = state.pending.then(async () => {
            if (state.signal.aborted) return;
            const result = await state.call('input', { text, sequence: state.sequence, generation });
            if (result?.nextSequence !== state.sequence + 1) throw Error('Unconfirmed input');
            state.sequence = result.nextSequence;
            state.count--;
          }).catch(() => state.fail(label('Input unconfirmed. Reconnect and inspect the screen before typing again.',
            '输入结果未确认。请重新连接并检查屏幕，勿重复输入。')));
        }
        function history(direction) {
          const state = link.current;
          if (!panel.readOnly || !ready || masked || !state || state.signal.aborted) return;
          state.call('history', { direction }).catch(() => {
            if (!state.signal.aborted) setNotice(label('History unavailable.', '历史记录不可用。'));
          });
        }
        function onKeyDown(event) {
          if (!event.isTrusted) return;
          if (panel.readOnly && ['PageUp', 'PageDown', 'Escape'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            return history(event.key === 'Escape' ? 'live' : event.key === 'PageUp' ? 'previous' : 'next');
          }
          if (!writable) return;
          if (event.ctrlKey && event.key.toLowerCase() === 'c') {
            const selection = event.currentTarget.ownerDocument.getSelection();
            if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
          }
          const text = keyText(event, frame.modes);
          if (text === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          send(text);
        }
        function onPaste(event) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.isTrusted || !writable) return;
          const text = event.clipboardData.getData('text/plain');
          if (!text) return;
          if (new TextEncoder().encode(text).length > 8192 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) {
            setNotice(label('Paste blocked. Use plain text up to 8 KiB without terminal control codes.',
              '无法粘贴。请使用不含终端控制码、大小不超过 8 KiB 的纯文本。'));
            return;
          }
          setNotice('');
          send('\x1b[200~' + text + '\x1b[201~');
        }
        function action(name, shortcut, enabled) {
          return h(Button, { size: 'sm', variant: 'outline', disabled: !enabled, title: 'Ctrl+] ' + shortcut,
            onClick: event => {
              if (!event.isTrusted || !enabled) return;
              send(prefix + shortcut);
              screen.current?.focus({ preventScroll: true });
            } }, name);
        }
        const owner = !ready ? error ? label('Disconnected', '已断开') : label('Connecting…', '正在连接…') :
          masked ? label('Private', '私密模式') :
          control.owner === 'human' && control.disconnected ? label('Human offline', '人工已离线') :
          control.mine ? frame.private ? label('Private input', '私密输入') : label('You', '你正在控制') :
            control.owner === 'agent' ? control.agent || label('Agent', '智能体') :
              control.owner === 'human' ? label('Human', '人工控制') : label('Available', '可接管');
        return h('section', { 'data-vtb-panel': true, 'data-vtb-ready': ready, 'data-sidebar-terminal': true },
          h('div', { className: 'vtb-actions' },
            h('span', { role: 'status', title: session }, owner, panel.readOnly ? label(' · Read only', ' · 只读') : ''),
            !panel.readOnly && action(label('Take control', '接管'), 't', writable && !control.mine),
            !panel.readOnly && action(label('Hand back', '交还'), 'g', writable && control.mine && !frame.private),
            !panel.readOnly && action(frame?.private ? label('End private input', '结束私密输入') : label('Private input', '私密输入'),
              frame?.private ? 'P' : 'p', writable && control.mine),
            panel.readOnly && h(Button, { size: 'sm', variant: 'outline', disabled: !ready || masked,
              onClick: () => history('previous'), title: 'PageUp' }, label('History', '历史')),
            panel.readOnly && h(Button, { size: 'sm', variant: 'outline', disabled: !ready || masked,
              onClick: () => history('live'), title: 'Esc' }, label('Live', '实时')),
            h(Button, { size: 'sm', variant: 'outline', onClick: close, title: panel.readOnly ? undefined : 'Ctrl+] d' }, label('Detach', '分离'))),
          error && h('div', { className: 'vtb-actions', role: 'alert' }, error,
            h(Button, { size: 'sm', variant: 'outline', onClick: () => setAttempt(n => n + 1) }, label('Reconnect', '重新连接'))),
          notice && h('div', { className: 'vtb-actions', role: 'status' }, notice),
          h('div', { ref: screen, role: 'application', 'aria-label': 'VTB terminal', tabIndex: 0, dir: 'ltr',
            className: 'vtb-screen', style: { fontFamily: font, fontSize }, onKeyDown, onPaste,
            onCompositionEnd: e => { if (e.isTrusted) send(e.data); } },
          masked ? label('Private input is active in another view.', '其他窗口正在进行私密输入。') :
            frame && h('div', { ref: content, className: 'vtb-grid', style: { width: frame.cols + 'ch' } }, grid(frame, height))));
      }

      function Body({ useTabInfo, useTheme, agentId }) {
        const { tab, panel: pane } = useTabInfo();
        const theme = useTheme(value => value);
        const panel = tab.navigation.params;
        const panelId = panel?.panelId;
        useEffect(() => {
          if (!panelId || !pane.isFloating) return;
          floating.add(panelId);
          return () => { floating.delete(panelId); };
        }, [panelId, pane.isFloating]);
        if (!tab.visible) return null;
        if (!panelId) return h(Connect, { key: tab.id, agentId, tab });
        return h(Terminal, { key: panelId, panel, agentId, theme, close: tab.actions.close });
      }
      function Title({ useTabInfo }) {
        const { tab } = useTabInfo();
        const session = tab.navigation.params?.session;
        return h('span', { className: 'vtb-title' }, h(IconApiOutlineRegular, { size: 16 }),
          session ? 'VTB ' + session.slice(0, 8) : connectTitle());
      }

      ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind: 'vtb', multiple: true, title: () => 'VTB',
        guide: [{ id: 'connect', order: 25, title: connectTitle, icon: IconApiOutlineRegular,
          description: () => label('Open a shared terminal by session UUID', '通过会话 UUID 打开共享终端') }],
      }), 'vtb.tab');
      ctx.effect(() => sidebar.registerCloseHandler('vtb', (agentId, tab) => {
        const panelId = panelFor(agentId, tab)?.panelId;
        if (!panelId || closing.has(panelId)) return;
        closing.add(panelId);
        void rpc('close', { agentId, panelId }).catch(() => {}).finally(() => closing.delete(panelId));
      }), 'vtb.close');
      function slot(name, component) {
        return ctx.slots.inject(name, () => ctx.slots.register({ name, key: id,
          inject: agentId => ({ agentId }) }, component));
      }
      ctx.effect(() => slot('sidebar.right.pane.tab', Body), 'vtb.body');
      ctx.effect(() => slot('sidebar.right.pane.tab.title', Title), 'vtb.title');
      // Blank chats omit the header actions. DSH publishes the foreground
      // session even while the dock is collapsed, before any tab is mounted.
      ctx.effect(() => {
        let current, stop;
        const sync = () => {
          const agentId = sidebar.mounted.getSnapshot();
          if (agentId === current) return;
          stop?.();
          current = agentId;
          stop = agentId ? watch(agentId) : undefined;
        };
        const unsubscribe = sidebar.mounted.subscribe(sync);
        sync();
        return () => { unsubscribe(); stop?.(); };
      }, 'vtb.watch');
    }

    return { inject: ['connection', 'slots', 'sidebarRight', 'sidebarRightTabs', 'theme', 'locale'], apply };
  },
  meta: () => ({ stylesheets: { 'vtb.css': { text: () => `
    [data-vtb-panel] { display:flex;flex:1;flex-direction:column;height:100%;min-width:0;min-height:0;box-sizing:border-box;
      color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:13px }
    [data-vtb-panel] .vtb-actions { display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:7px 10px;
      background:var(--dsw-alias-bg-l2);border-bottom:1px solid var(--dsw-alias-border-l3) }
    [data-vtb-panel] .vtb-actions [role=status] { margin-inline-end:auto;max-width:24ch;overflow:hidden;white-space:nowrap;text-overflow:ellipsis }
    [data-vtb-panel] .vtb-screen { flex:1;margin:8px;min-height:0;min-width:0;overflow:auto;outline-offset:3px;
      font-variant-ligatures:none;letter-spacing:0;white-space:pre;user-select:text }
    [data-vtb-panel] .vtb-screen:focus-visible { outline:1px solid var(--dsw-alias-border-l3) }
    [data-vtb-panel] .vtb-grid { position:relative;isolation:isolate;cursor:text }
    [data-vtb-panel] .vtb-cursor { position:absolute;width:1ch;pointer-events:none;box-shadow:inset 0 0 0 1px currentColor }
    [data-vtb-panel] .vtb-screen:focus .vtb-cursor { background:white;mix-blend-mode:difference;box-shadow:none }
    .vtb-title { display:inline-flex;align-items:center;gap:6px;white-space:nowrap }
    [data-vtb-connect] { display:flex;flex:1;align-items:safe center;justify-content:center;min-width:0;min-height:0;
      overflow:auto;padding:20px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base) }
    [data-vtb-connect] .vtb-connect-inner { display:flex;flex-direction:column;align-items:stretch;gap:12px;
      width:360px;max-width:100%;min-width:0 }
    [data-vtb-connect] h3 { margin:0;font-size:16px;font-weight:600;line-height:1.35 }
    [data-vtb-connect] p { margin:0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.5 }
    [data-vtb-connect] [role=alert] { color:var(--dsw-alias-state-error,#d34c50) }
    [data-vtb-connect] input { font:13px ui-monospace,Consolas,monospace }
    [data-vtb-connect] .vtb-connect-actions { display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px }
    [data-vtb-connect] button { align-self:flex-end;min-width:76px }
    @keyframes vtb-blink { 50% { opacity:0 } }
    @media (prefers-reduced-motion:reduce) { [data-vtb-panel] .vtb-grid span { animation:none !important } }
  ` } } }),
});
