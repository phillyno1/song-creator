(function (root) {
  'use strict';
  const metadataLine = /^\s*% BandSuite-view:\s*(.*)$/;

  function readState(text) {
    for (const line of String(text).split(/\r?\n/)) {
      const match = line.match(metadataLine);
      if (!match) continue;
      try {
        const value = JSON.parse(match[1]);
        if (value?.version !== 1) continue;
        return {
          present: true,
          hiddenVoices: Array.isArray(value.hiddenVoices) ? [...new Set(value.hiddenVoices.filter(id => typeof id === 'string'))] : [],
          activeVoice: typeof value.activeVoice === 'string' ? value.activeVoice : null
        };
      } catch { /* Ignore malformed view preferences without changing the music. */ }
    }
    return { present: false, hiddenVoices: [], activeVoice: null };
  }

  function writeState(text, state) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = String(text).split(eol);
    const line = '% BandSuite-view: ' + JSON.stringify({ version: 1, hiddenVoices: [...new Set(state.hiddenVoices || [])], activeVoice: state.activeVoice || null });
    let replaced = false;
    const result = lines.filter(value => {
      if (!metadataLine.test(value)) return true;
      if (replaced) return false;
      replaced = true;
      return true;
    }).map(value => metadataLine.test(value) ? line : value);
    if (!replaced) {
      const x = result.findIndex(value => /^X:/.test(value));
      result.splice(x < 0 ? 0 : x + 1, 0, line);
    }
    return result.join(eol);
  }

  function parseLayout(layout) {
    const tokens = [...String(layout).split('%')[0].matchAll(/[()[\]{}|]|[^\s()[\]{}|]+/g)]
      .map(match => ({ value: match[0], start: match.index, end: match.index + match[0].length }));
    const root = { children: [] };
    const stack = [root];
    const pairs = { ')': '(', ']': '[', '}': '{' };
    for (const token of tokens) {
      if ('([{'.includes(token.value)) {
        const group = { open: token, children: [] };
        stack[stack.length - 1].children.push(group);
        stack.push(group);
      } else if (Object.hasOwn(pairs, token.value)) {
        if (stack.length === 1 || stack[stack.length - 1].open.value !== pairs[token.value]) return null;
        stack.pop().close = token;
      } else stack[stack.length - 1].children.push(token);
    }
    return stack.length === 1 ? root : null;
  }

  function scoreGroups(layout) {
    const tree = parseLayout(layout);
    if (!tree) return [];
    const ids = node => node.children ? node.children.flatMap(ids) : node.value === '|' ? [] : [node.value];
    const groups = node => node.open?.value === '(' ? [ids(node)] : node.children ? node.children.flatMap(groups) : node.value === '|' ? [] : [[node.value]];
    return groups(tree).filter(group => group.length);
  }

  function filterLayout(layout, visibleIds) {
    const tree = parseLayout(layout);
    if (!tree) return layout;
    const visible = new Set(visibleIds);
    const output = layout.split('').map(char => /\s/.test(char) ? char : ' ');
    const keep = token => { for (let i = token.start; i < token.end; i++) output[i] = layout[i]; };
    function visit(node) {
      if (!node.children) {
        if (node.value === '|' || !visible.has(node.value)) return false;
        keep(node); return true;
      }
      const remaining = node.children.map(child => visit(child));
      let preceding = false;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.value === '|') {
          if (preceding && remaining.slice(i + 1).some(Boolean)) { keep(child); preceding = false; }
        } else if (remaining[i]) preceding = true;
      }
      const count = remaining.filter(Boolean).length;
      if (count > 1 && node.open) { keep(node.open); keep(node.close); }
      return count > 0;
    }
    visit(tree);
    return output.join('');
  }

  function voiceIds(text) {
    const ids = new Set();
    for (const line of String(text).split(/\r?\n/)) {
      if (/^\s*%/.test(line)) continue;
      const body = line.split('%')[0];
      for (const match of body.matchAll(/(?:^V:|\[V:)\s*([^\s\]]+)/g)) ids.add(match[1]);
    }
    return ids.size ? [...ids] : ['melody'];
  }

  function project(text) {
    const state = readState(text);
    const ids = voiceIds(text);
    const hidden = new Set(state.hiddenVoices);
    const visible = ids.filter(id => !hidden.has(id));
    if (!visible.length) return '';
    if (!ids.some(id => hidden.has(id))) return text;
    let currentVoice = null;
    // Mask only the render copy. Keeping offsets/newlines intact makes notation
    // selections point into the original full ABC even when earlier voices hide.
    const mask = value => value.replace(/[^\r\n]/g, ' ');
    return String(text).split(/(\r?\n)/).map(line => {
      if (/^\r?\n$/.test(line) || !line.trim() || /^\s*%/.test(line) && !/^\s*%%(?:score|staves)\b/.test(line)) return line;
      const layout = line.match(/^(\s*%%(?:score|staves)\s+)(.*)$/);
      if (layout) return layout[1] + filterLayout(layout[2], visible);
      const declaration = line.match(/^\s*V:\s*([^\s]+)/);
      if (declaration) {
        currentVoice = declaration[1];
        return hidden.has(currentVoice) ? '%' + mask(line.slice(1)) : line;
      }
      let start = 0;
      let result = '';
      for (const match of line.matchAll(/\[V:\s*([^\s\]]+)[^\]]*\]/g)) {
        result += hidden.has(currentVoice) ? mask(line.slice(start, match.index)) : line.slice(start, match.index);
        currentVoice = match[1];
        result += hidden.has(currentVoice) ? mask(match[0]) : match[0];
        start = match.index + match[0].length;
      }
      result += hidden.has(currentVoice) ? mask(line.slice(start)) : line.slice(start);
      return !result.trim() && line.trim() ? '%' + result.slice(1) : result;
    }).join('');
  }

  const api = { readState, writeState, scoreGroups, filterLayout, voiceIds, project };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BandSuiteVoiceVisibility = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
