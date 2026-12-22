// Public profiles, follow, friends-only chat, friend feed
import { getApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, doc, getDoc, getDocs, setDoc, deleteDoc, addDoc, collection, query, where, orderBy, limit, onSnapshot, serverTimestamp, runTransaction } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

const app = getApp(), auth = getAuth(app), db = getFirestore(app);
let me = null, profile = null, stopChat = null, friendTracks = [];

const el = (tag, text = "", onclick) => {
  const n = document.createElement(tag);
  n.textContent = text;
  if (onclick) n.onclick = () => Promise.resolve(onclick()).catch((e) => { console.error(e); alert("That didn't work. Try again."); });
  if (tag === "button") n.style.cssText = "margin:4px;padding:6px 12px;border-radius:16px;border:1px solid #444;background:#222;color:#fff";
  if (tag === "input") n.style.cssText = "padding:8px;border-radius:8px;border:1px solid #444;background:#111;color:#fff";
  return n;
};
const panel = el("div");
panel.style.cssText = "display:none;position:fixed;inset:60px 0 0 auto;width:min(380px,100%);overflow:auto;background:#141418;color:#fff;padding:16px;z-index:999";
const toggle = el("button", "👥 Friends", () => {
  const open = panel.style.display === "none";
  panel.style.display = open ? "block" : "none";
  if (open) return home(); else stopChat?.();
});
toggle.style.position = "fixed";
toggle.style.right = toggle.style.bottom = "12px";
toggle.style.zIndex = 1000;
document.body.append(panel, toggle);

const following = async () => (await getDocs(query(collection(db, "follows"), where("from", "==", me.uid)))).docs.map((d) => d.data().to);
const getProfile = async (uid) => (await getDoc(doc(db, "profiles", uid))).data();

async function claim(name) {
  name = name.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(name)) return alert("Use 3-20 letters, numbers or _");
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "usernames", name);
    if ((await tx.get(ref)).exists()) throw new Error("taken");
    tx.set(ref, { uid: me.uid });
    tx.set(doc(db, "profiles", me.uid), { username: name, recent: [] });
  });
  return home();
}

async function home() {
  stopChat?.();
  if (!me) return panel.replaceChildren(el("p", "Sign in to use Friends."));
  profile = await getProfile(me.uid);
  if (!profile) {
    const input = el("input");
    input.placeholder = "choose a username";
    return panel.replaceChildren(el("p", "Your profile and listening feed will be public."), input, el("button", "Save", () => claim(input.value)));
  }
  const search = el("input"), results = el("div"), feed = el("div");
  search.placeholder = "search usernames";
  const mine = await following();
  const row = async (uid, p) => {
    const line = el("div");
    const isFriend = mine.includes(uid) && (await getDoc(doc(db, "follows", `${uid}_${me.uid}`))).exists();
    const ref = doc(db, "follows", `${me.uid}_${uid}`);
    line.append(el("span", "@" + p.username), el("button", mine.includes(uid) ? "Unfollow" : "Follow", async () => {
      await (mine.includes(uid) ? deleteDoc(ref) : setDoc(ref, { from: me.uid, to: uid }));
      await home();
    }));
    if (isFriend) line.append(el("button", "Chat", () => chat(uid, p.username)));
    return line;
  };
  const find = el("button", "Search", async () => {
    const q = search.value.trim().toLowerCase();
    const snap = await getDocs(query(collection(db, "profiles"), where("username", ">=", q), where("username", "<=", q + "\uf8ff"), limit(10)));
    results.replaceChildren(...(await Promise.all(snap.docs.filter((d) => d.id !== me.uid).map((d) => row(d.id, d.data())))));
  });
  const people = await Promise.all(mine.map(async (uid) => [uid, await getProfile(uid)]));
  const known = people.filter(([, p]) => p);
  friendTracks = known.flatMap(([, p]) => (p.recent || []).map((r) => ({ ...r, by: p.username }))).sort((a, b) => b.at - a.at);
  feed.append(...friendTracks.slice(0, 30).map((t, i) => {
    const card = el("div", `@${t.by} · ${GENRE_NAMES[t.mode] || t.mode} · ${t.seedId}`);
    card.append(el("button", "▶", () => play(i)));
    return card;
  }));
  panel.replaceChildren(el("h3", "@" + profile.username), search, find, results,
    el("h4", "Following"), ...(await Promise.all(known.map(([uid, p]) => row(uid, p)))),
    el("h4", "Feed (next button skips through it)"), feed);
}

// reels-style: queue the whole feed from the chosen card
function play(i) {
  playlistQueue = friendTracks.map((t) => ({ seedId: t.seedId }));
  playlistIndex = i;
  pendingSharedSeed = friendTracks[i].seedId;
  panel.style.display = "none";
  startTrack(true, "FEED");
}

function chat(uid, name) {
  stopChat?.();
  const msgs = collection(db, "chats", [me.uid, uid].sort().join("_"), "messages");
  const list = el("div"), input = el("input");
  const send = async () => {
    const text = input.value.trim().slice(0, 500);
    if (!text) return;
    input.value = "";
    await addDoc(msgs, { from: me.uid, text, at: serverTimestamp() });
  };
  input.onkeydown = (e) => e.key === "Enter" && send();
  panel.replaceChildren(el("button", "← Back", home), el("h3", "@" + name), list, input, el("button", "Send", send));
  stopChat = onSnapshot(query(msgs, orderBy("at", "desc"), limit(50)), (s) =>
    list.replaceChildren(...s.docs.reverse().map((d) => el("p", (d.data().from === me.uid ? "You: " : `@${name}: `) + d.data().text))));
}

// share finished or liked tracks to your own feed
async function share(seedId, mode) {
  const p = me && (await getProfile(me.uid));
  if (!p) return;
  const recent = [{ seedId, mode, at: Date.now() }, ...(p.recent || []).filter((r) => r.seedId !== seedId)].slice(0, 15);
  await setDoc(doc(db, "profiles", me.uid), { ...p, recent });
}
const baseStart = window.startTrack;
window.startTrack = (manualSkip, label, natural) => {
  if (song && manualSkip && (natural || likedCurrent)) share(song.seedId, song.mode).catch(console.warn);
  return baseStart(manualSkip, label, natural);
};
// friends' listening nudges Auto-Mix: about 1 pick in 4 uses one of their genres
const baseResolve = window.resolveNextMode;
window.resolveNextMode = (seed) =>
  !seed && selectedMode === "mix" && friendTracks.length && Math.random() < 0.25
    ? friendTracks[Math.floor(Math.random() * friendTracks.length)].mode
    : baseResolve(seed);

onAuthStateChanged(auth, (user) => {
  me = user; friendTracks = [];
  stopChat?.();
  if (panel.style.display !== "none") home().catch(console.error);
});
