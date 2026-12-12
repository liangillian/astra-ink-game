// ASTRA:INK 養成遊戲 — GitHub 靜態版存檔層
// Muse 版的存檔在 server DB；靜態版沒有後端，這支檔案攔截遊戲對
// ./actions 的請求，改用 localStorage 實作同一組 actions，
// 所以主線、記事本、背景音、沉浸場景等功能與 Muse 版一致，
// 存檔只存在玩家自己的瀏覽器裡。
(function () {
  "use strict";
  var KEY = "astra-ink-static-save-v1";
  var MEMBER_IDS = ["viren", "silas", "nova", "noir"];
  var AP_PER_DAY = 6;
  var INITIAL = {
    viren: { mood: 55, energy: 75 },
    silas: { mood: 50, energy: 70 },
    nova: { mood: 75, energy: 90 },
    noir: { mood: 55, energy: 80 },
  };

  function freshSave() {
    return {
      day: 1,
      ap: AP_PER_DAY,
      story: { chapter: 1, step: 0, unlocked: 1, completed: false, version: 2 },
      members: MEMBER_IDS.map(function (id) {
        return {
          memberId: id,
          mood: INITIAL[id].mood,
          energy: INITIAL[id].energy,
          affinity: 0,
          exp: 0,
          interactions: 0,
        };
      }),
      log: [],
      notes: [],
      routes: [],
      achievements: [],
      music: {
        playlist: [],
        queue: [],
        currentTrack: null,
        positionSec: 0,
        repeatMode: "all",
        shuffle: false,
      },
      player: { name: "", preferredNickname: "", customNicknames: {}, unlockedNicknames: [] },
      nextLogId: 1,
      nextNoteId: 1,
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return freshSave();
      var save = JSON.parse(raw);
      if (!save || !Array.isArray(save.members)) return freshSave();
      save.routes = Array.isArray(save.routes) ? save.routes : [];
      save.achievements = Array.isArray(save.achievements) ? save.achievements : [];
      save.notes = Array.isArray(save.notes) ? save.notes : [];
      // 舊存檔沒有音樂歌單欄位時補預設值，保留既有進度
      if (!save.music || !Array.isArray(save.music.playlist)) {
        save.music = {
          playlist: [],
          queue: [],
          currentTrack: null,
          positionSec: 0,
          repeatMode: "all",
          shuffle: false,
        };
      }
      save.music.queue = Array.isArray(save.music.queue) ? save.music.queue : [];
      save.log = Array.isArray(save.log) ? save.log : [];
      // 舊存檔沒有玩家名字／暱稱欄位時補預設值，保留既有進度（不重置）
      if (!save.player || typeof save.player !== "object") {
        save.player = { name: "", preferredNickname: "", customNicknames: {}, unlockedNicknames: [] };
      }
      save.player.name = typeof save.player.name === "string" ? save.player.name : "";
      save.player.preferredNickname = typeof save.player.preferredNickname === "string" ? save.player.preferredNickname : "";
      if (!save.player.customNicknames || typeof save.player.customNicknames !== "object") save.player.customNicknames = {};
      save.player.unlockedNicknames = Array.isArray(save.player.unlockedNicknames) ? save.player.unlockedNicknames : [];
      // 舊存檔沒有 version = 加厚前的主線敘述（v1），遊戲會換算步數後存回 v2
      if (save.story && typeof save.story.version !== "number") save.story.version = 1;
      save.nextLogId = save.nextLogId || 1;
      save.nextNoteId = save.nextNoteId || 1;
      return save;
    } catch (e) {
      return freshSave();
    }
  }

  function persist(save) {
    try {
      localStorage.setItem(KEY, JSON.stringify(save));
    } catch (e) {
      /* storage full / private mode: game continues in-memory */
    }
  }

  var clamp = function (v, lo, hi) {
    return Math.max(lo, Math.min(hi, Math.round(v)));
  };

  function publicState(save) {
    return {
      player: save.player,
      day: save.day,
      ap: save.ap,
      apPerDay: AP_PER_DAY,
      story: save.story,
      members: save.members,
      log: save.log.slice(0, 60),
      routes: save.routes,
      achievements: save.achievements,
      storyLog: save.log
        .filter(function (row) {
          return row.kind.indexOf("主線") === 0;
        })
        .slice(0, 60),
    };
  }

  var actions = {
    getState: function (save) {
      return publicState(save);
    },

    applyInteraction: function (save, args) {
      if (args.apCost > save.ap) return { ok: false, state: publicState(save) };
      var member = save.members.find(function (m) {
        return m.memberId === args.memberId;
      });
      if (!member) return { ok: false, state: publicState(save) };
      member.mood = clamp(member.mood + args.dMood, 0, 100);
      member.energy = clamp(member.energy + args.dEnergy, 0, 100);
      member.affinity = clamp(member.affinity + args.dAffinity, 0, 9999);
      member.exp += args.dExp;
      // 上一步退回（revert）：只還原數值，不記互動次數、不寫對話紀錄
      if (!args.revert) member.interactions += 1;
      save.ap -= args.apCost;
      if (!args.revert) save.log.unshift({
        id: save.nextLogId++,
        memberId: args.memberId,
        kind: args.kind,
        emotion: args.emotion,
        line: args.line,
        day: save.day,
        createdAt: new Date().toISOString(),
      });
      save.log = save.log.slice(0, 200);
      return { ok: true, state: publicState(save) };
    },

    saveStoryProgress: function (save, args) {
      save.story = {
        chapter: args.chapter,
        step: args.step,
        unlocked: Math.max(save.story.unlocked, args.unlocked),
        completed: save.story.completed || args.completed,
        version: Math.max(save.story.version || 1, args.version || 2),
      };
      return { state: publicState(save) };
    },

    endDay: function (save) {
      save.members.forEach(function (m) {
        var drift = m.mood > 60 ? -6 : m.mood < 50 ? 8 : 2;
        m.energy = clamp(m.energy + 55, 0, 100);
        m.mood = clamp(m.mood + drift, 0, 100);
      });
      save.day += 1;
      save.ap = AP_PER_DAY;
      return { state: publicState(save) };
    },

    listNotes: function (save) {
      return {
        notes: save.notes.slice().sort(function (a, b) {
          return b.updatedAt < a.updatedAt ? -1 : 1;
        }),
      };
    },

    saveNote: function (save, args) {
      var now = new Date().toISOString();
      if (args.id) {
        var note = save.notes.find(function (n) {
          return n.id === args.id;
        });
        if (note) {
          note.title = args.title;
          note.content = args.content;
          note.tag = args.tag;
          note.updatedAt = now;
        }
      } else {
        save.notes.push({
          id: save.nextNoteId++,
          title: args.title,
          content: args.content,
          tag: args.tag,
          createdAt: now,
          updatedAt: now,
        });
      }
      return { ok: true };
    },

    deleteNote: function (save, args) {
      save.notes = save.notes.filter(function (n) {
        return n.id !== args.id;
      });
      return { ok: true };
    },

    completeRoute: function (save, args) {
      var existing = save.routes.find(function (r) { return r.routeId === args.routeId; });
      if (existing && existing.completed) return { ok: true, alreadyCompleted: true, state: publicState(save) };
      var now = new Date().toISOString();
      if (existing) {
        existing.memberId = args.memberId || "";
        existing.completed = true;
        existing.ending = args.ending;
        existing.updatedAt = now;
      } else {
        save.routes.push({ routeId: args.routeId, memberId: args.memberId || "", completed: true, ending: args.ending, updatedAt: now });
      }
      return { ok: true, alreadyCompleted: false, state: publicState(save) };
    },

    unlockAchievement: function (save, args) {
      var existing = save.achievements.find(function (a) { return a.achievementId === args.achievementId; });
      if (existing) return { ok: true, alreadyUnlocked: true, state: publicState(save) };
      save.achievements.push({ achievementId: args.achievementId, title: args.title, unlockedAt: new Date().toISOString() });
      return { ok: true, alreadyUnlocked: false, state: publicState(save) };
    },

    getMusicState: function (save) {
      return { music: save.music };
    },

    saveMusicState: function (save, args) {
      save.music = {
        playlist: Array.isArray(args.playlist) ? args.playlist : [],
        queue: Array.isArray(args.queue) ? args.queue : [],
        currentTrack: args.currentTrack || null,
        positionSec: typeof args.positionSec === "number" ? args.positionSec : 0,
        repeatMode: args.repeatMode || "all",
        shuffle: !!args.shuffle,
      };
      return { ok: true, music: save.music };
    },

    savePlayerProfile: function (save, args) {
      save.player = {
        name: (args.name || "").trim(),
        preferredNickname: (args.preferredNickname || "").trim(),
        customNicknames: args.customNicknames || {},
        unlockedNicknames: save.player.unlockedNicknames || [],
      };
      return { ok: true, state: publicState(save) };
    },

    unlockNickname: function (save, args) {
      var key = args.memberId + ":" + args.tier;
      if (save.player.unlockedNicknames.indexOf(key) !== -1) {
        return { ok: true, alreadyUnlocked: true, state: publicState(save) };
      }
      save.player.unlockedNicknames.push(key);
      return { ok: true, alreadyUnlocked: false, state: publicState(save) };
    },

    resetGame: function () {
      var save = freshSave();
      persist(save);
      return { state: publicState(save) };
    },
  };

  var originalFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : input && input.url;
    if (url && /\/actions(\?|$)/.test(url) && init && init.method === "POST") {
      var payload = {};
      try {
        payload = JSON.parse(init.body || "{}");
      } catch (e) {
        payload = {};
      }
      var handler = actions[payload.action];
      if (!handler) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: "unknown action" }), {
            status: 404,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      var save = load();
      var data = handler(save, payload.args || {});
      if (payload.action !== "resetGame") persist(save);
      return Promise.resolve(
        new Response(JSON.stringify({ data: data }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }
    return originalFetch(input, init);
  };
})();
