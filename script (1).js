// ---------- PART A: Firebase authentication + shared Firestore data ----------
import { auth, db } from './firebase.js';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  collection,
  doc,
  setDoc,
  serverTimestamp,
  onSnapshot,
  query,
  where,
  updateDoc
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

var DB = { users: [], events: [], notes: [], me: null };
var eventsUnsub = null;
var notesUnsub = null;
var profilesUnsub = null;
var REMIND_GAP = 60 * 1000;

function stopLiveListeners() {
  [eventsUnsub, notesUnsub, profilesUnsub].forEach(function (fn) {
    if (fn) fn();
  });
  eventsUnsub = notesUnsub = profilesUnsub = null;
}

function save() {
  // Data is written directly to Firestore by each action.
}

function reportFirestoreError(error, fallback) {
  console.error(fallback, error);
  toast(fallback + (error && error.code === 'permission-denied' ? ' Check your Firestore Rules.' : ''));
}

function persistEvent(e) {
  return updateDoc(doc(db, 'events', e.id), {
    pay: e.pay,
    updatedAt: serverTimestamp()
  });
}

// ---------- PART B: helpers ----------
var state = { tab: 'login', err: '', view: 'home', bell: false };

function esc(t) {
  return String(t).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function inr(n) {
  return '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN');
}

function timeText(ts) {
  return new Date(ts).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function duration(ms) {
  var min = Math.round(ms / 60000);
  if (min < 1) return 'under a minute';
  if (min < 60) return min + ' min';

  var h = Math.floor(min / 60);
  if (h < 24) return h + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');

  var d = Math.floor(h / 24);
  return d + (d === 1 ? ' day' : ' days');
}

function ago(ts) {
  var ms = Date.now() - ts;
  return ms < 60000 ? 'just now' : duration(ms) + ' ago';
}

function currentUser() {
  return DB.users.find(function (u) {
    return u.id === DB.me;
  });
}

function userById(id) {
  return DB.users.find(function (u) {
    return u.id === id;
  }) || { name: 'Unknown', upi: '' };
}

function eventById(id) {
  return DB.events.find(function (e) {
    return e.id === id;
  });
}

function membersOf(e) {
  return e.members || [e.createdBy];
}

function payerOf(e) {
  return e.payerId || e.createdBy;
}

function debtorsOf(e) {
  return membersOf(e).filter(function (id) {
    return id !== payerOf(e);
  });
}

function shareFor(e, id) {
  var amount = (e.pct && e.pct[id] != null)
    ? e.total * e.pct[id] / 100
    : e.total / membersOf(e).length;

  return Math.round(amount * 100) / 100;
}

function pctOf(e, id) {
  return (e.pct && e.pct[id] != null) ? e.pct[id] : null;
}

function statusOf(e, debtorId) {
  return (e.pay && e.pay[debtorId] && e.pay[debtorId].status) || 'pending';
}

function unpaidDebtors(e) {
  return debtorsOf(e).filter(function (id) {
    return statusOf(e, id) !== 'settled';
  });
}

function remainingOf(e) {
  return unpaidDebtors(e).reduce(function (sum, id) {
    return sum + shareFor(e, id);
  }, 0);
}

function isDone(e) {
  return unpaidDebtors(e).length === 0;
}

function iOwe(e) {
  if (payerOf(e) === DB.me) return 0;
  return statusOf(e, DB.me) !== 'settled' ? shareFor(e, DB.me) : 0;
}

function iAmOwed(e) {
  return payerOf(e) === DB.me ? remainingOf(e) : 0;
}

function upiLink(e, debtorId) {
  var payer = userById(payerOf(e));

  return 'upi://pay?pa=' + encodeURIComponent(payer.upi) +
    '&pn=' + encodeURIComponent(payer.name) +
    '&am=' + shareFor(e, debtorId).toFixed(2) +
    '&cu=INR' +
    '&tn=' + encodeURIComponent(e.name);
}

function paidAt(e, id) {
  var p = (e.pay && e.pay[id]) || {};
  return p.claimedAt || p.settledAt || 0;
}

// ---------- PART B2: notifications ----------

async function notify(toId, text, eventId) {
  if (!DB.me || !eventId) return;

  try {
    await setDoc(doc(collection(db, 'notifications')), {
      to: toId,
      from: DB.me,
      text: text,
      eventId: eventId,
      createdAt: serverTimestamp(),
      read: false
    });
  } catch (error) {
    reportFirestoreError(error, 'Could not send notification.');
  }
}

function myNotes() {
  return DB.notes;
}

function unreadCount() {
  return myNotes().filter(function (n) {
    return !n.read;
  }).length;
}

function toggleBell() {
  state.bell = !state.bell;
  render();
}

async function markAllRead() {
  var unread = DB.notes.filter(function (n) {
    return !n.read;
  });

  for (var i = 0; i < unread.length; i++) {
    try {
      await updateDoc(doc(db, 'notifications', unread[i].id), {
        read: true
      });
    } catch (error) {
      reportFirestoreError(error, 'Could not update notifications.');
    }
  }
}

function toast(msg) {
  var t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);

  setTimeout(function () {
    t.remove();
  }, 2600);
}

function browserNotify(text) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('SplitSettle', { body: text });
    }
  } catch (e) {}
}

function enableAlerts() {
  if (!('Notification' in window)) {
    toast('This browser does not support alerts.');
    return;
  }

  Notification.requestPermission().then(function (p) {
    toast(p === 'granted'
      ? 'Alerts turned on.'
      : 'Alerts blocked. Reminders still show inside the app.');
    render();
  });
}

// ---------- PART C: sign up and log in ----------

async function submitAuth(event) {
  event.preventDefault();

  var f = event.target;
  var email = f.email.value.trim().toLowerCase();
  var password = f.password.value;
  state.err = '';

  try {
    if (state.tab === 'signup') {
      var name = f.name.value.trim();
      var upi = f.upi.value.trim();

      if (!name) {
        state.err = 'Enter your name.';
        return render();
      }

      if (password.length < 6) {
        state.err = 'Use at least 6 characters for your password.';
        return render();
      }

      var credential = await createUserWithEmailAndPassword(auth, email, password);

      await updateProfile(credential.user, {
        displayName: name
      });

      await setDoc(doc(db, 'users', credential.user.uid), {
        name: name,
        upi: upi,
        createdAt: serverTimestamp()
      });

    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }

  } catch (error) {
    console.error('Firebase authentication error:', error);

    var messages = {
      'auth/email-already-in-use': 'That email is already registered. Log in instead.',
      'auth/invalid-email': 'Enter a valid email address.',
      'auth/weak-password': 'Use a stronger password with at least 6 characters.',
      'auth/invalid-credential': 'Email or password is incorrect.',
      'auth/user-not-found': 'No account was found for this email.',
      'auth/wrong-password': 'Email or password is incorrect.',
      'auth/too-many-requests': 'Too many attempts. Please try again later.',
      'auth/network-request-failed': 'Network error. Check your internet connection.'
    };

    state.err = messages[error.code] ||
      'Could not sign in. ' + (error.message || 'Please try again.');

    render();
  }
}

async function logout() {
  try {
    await signOut(auth);
    state.view = 'home';
    state.bell = false;
  } catch (error) {
    console.error(error);
    toast('Could not log out. Please try again.');
  }
}

function setTab(tab) {
  state.tab = tab;
  state.err = '';
  render();
}

// ---------- PART D: events ----------

function showNew() {
  state.view = 'new';
  state.err = '';
  state.bell = false;
  render();
}

function showHome() {
  state.view = 'home';
  state.err = '';
  render();
}

function formErr(msg) {
  document.getElementById('formerr').textContent = msg;
}

function pickedIds(f) {
  var ids = [DB.me];

  f.querySelectorAll('input[name=person]:checked').forEach(function (b) {
    ids.push(b.value);
  });

  ids.push(f.payer.value);

  return ids.filter(function (id, i) {
    return ids.indexOf(id) === i;
  });
}

function pctTotal() {
  var t = 0;

  document.querySelectorAll('#pctbox input[data-uid]').forEach(function (i) {
    t += parseFloat(i.value) || 0;
  });

  t = Math.round(t * 100) / 100;

  var el = document.getElementById('pcttotal');

  if (el) {
    el.textContent = 'Total: ' + t + '%' +
      (t === 100 ? ' ✓' : ' (must be 100%)');

    el.style.color = t === 100 ? '#1f7a3d' : '#b3261e';
  }

  return t;
}

function refreshSplit(ev) {
  var f = document.getElementById('evform');
  if (!f) return;

  var box = document.getElementById('pctbox');
  var isPct = f.mode.value === 'percent';

  box.style.display = isPct ? 'block' : 'none';

  if (!isPct) return;

  if (ev && ev.target && ev.target.dataset && ev.target.dataset.uid) {
    return pctTotal();
  }

  var ids = pickedIds(f);
  var each = Math.floor(10000 / ids.length) / 100;
  var first = Math.round((100 - each * (ids.length - 1)) * 100) / 100;

  box.innerHTML = '<label>Percentage for each person (must add up to 100)</label>' +
    ids.map(function (id, i) {
      var name = id === DB.me
        ? 'Me (' + userById(id).name + ')'
        : userById(id).name;

      var paid = id === f.payer.value
        ? ' <span class="tag ok">paid</span>'
        : '';

      return '<div class="pctrow"><span>' + esc(name) + paid + '</span><span>' +
        '<input type="number" min="0" max="100" step="0.01" data-uid="' +
        id + '" value="' + (i === 0 ? first : each) +
        '" oninput="pctTotal()"> %</span></div>';
    }).join('') +
    '<p id="pcttotal" class="sub"></p>';

  pctTotal();
}

// ---------- PART D1: create shared event ----------

async function addEvent(event) {
  event.preventDefault();

  var f = event.target;
  var total = parseFloat(f.total.value);

  if (!(total > 0)) {
    return formErr('Enter an amount greater than 0.');
  }

  var members = pickedIds(f);
  var payerId = f.payer.value;

  if (members.length < 2) {
    return formErr('Tick at least one other person.');
  }

  var pct = null;

  if (f.mode.value === 'percent') {
    pct = {};
    var sum = 0;
    var bad = false;

    f.querySelectorAll('#pctbox input[data-uid]').forEach(function (i) {
      var v = parseFloat(i.value);

      if (!(v >= 0)) bad = true;

      pct[i.dataset.uid] = v || 0;
      sum += v || 0;
    });

    sum = Math.round(sum * 100) / 100;

    if (bad || sum !== 100) {
      return formErr('Percentages must add up to exactly 100 (now ' + sum + ').');
    }
  }

  var pay = {};

  members.forEach(function (id) {
    if (id !== payerId) {
      pay[id] = { status: 'pending' };
    }
  });

  var ev = {
    id: uid(),
    name: f.eventName.value.trim(),
    total: total,
    createdBy: DB.me,
    createdAt: Date.now(),
    payerId: payerId,
    members: members,
    pct: pct,
    pay: pay
  };

  try {
    await setDoc(doc(db, 'events', ev.id), ev);

    var me = currentUser();

    for (var i = 0; i < members.length; i++) {
      var id = members[i];

      if (id === DB.me) continue;

      var message = id === payerId
        ? me.name + ' added you to "' + ev.name +
          '". You paid ' + inr(total) +
          ' and are owed ' + inr(remainingOf(ev)) + '.'
        : me.name + ' added you to "' + ev.name +
          '". You owe ' + inr(shareFor(ev, id)) +
          ' to ' + userById(payerId).name + '.';

      await notify(id, message, ev.id);
    }

    state.err = '';
    state.view = 'home';
    render();

  } catch (error) {
    reportFirestoreError(error, 'Could not create event.');
  }
}

// ---------- PART D2: payment confirmation ----------

async function markPaid(eventId) {
  var e = eventById(eventId);

  if (!e || payerOf(e) === DB.me || statusOf(e, DB.me) !== 'pending') {
    return;
  }

  if (!confirm(
    'Confirm that you paid ' + inr(shareFor(e, DB.me)) +
    ' to ' + userById(payerOf(e)).name + '?'
  )) {
    return;
  }

  var old = e.pay[DB.me] || {};

  e.pay[DB.me] = {
    status: 'claimed',
    claimedAt: Date.now(),
    lastReminderAt: old.lastReminderAt,
    remindCount: old.remindCount
  };

  try {
    await persistEvent(e);

    await notify(
      payerOf(e),
      currentUser().name + ' says they paid ' +
      inr(shareFor(e, DB.me)) + ' for "' + e.name +
      '". Please confirm.',
      e.id
    );

  } catch (error) {
    reportFirestoreError(error, 'Could not submit payment claim.');
  }
}

async function confirmReceived(eventId, debtorId) {
  var e = eventById(eventId);

  if (!e || payerOf(e) !== DB.me || statusOf(e, debtorId) !== 'claimed') {
    return;
  }

  var old = e.pay[debtorId] || {};

  e.pay[debtorId] = {
    status: 'settled',
    claimedAt: old.claimedAt,
    settledAt: Date.now()
  };

  try {
    await persistEvent(e);

    await notify(
      debtorId,
      currentUser().name + ' confirmed your payment of ' +
      inr(shareFor(e, debtorId)) + ' for "' + e.name +
      '". Thank you!',
      e.id
    );

  } catch (error) {
    reportFirestoreError(error, 'Could not confirm payment.');
  }
}

async function rejectClaim(eventId, debtorId) {
  var e = eventById(eventId);

  if (!e || payerOf(e) !== DB.me || statusOf(e, debtorId) !== 'claimed') {
    return;
  }

  if (!confirm(
    'Mark this as NOT received? ' +
    userById(debtorId).name + ' will have to pay again.'
  )) {
    return;
  }

  var old = e.pay[debtorId] || {};

  e.pay[debtorId] = {
    status: 'pending',
    lastReminderAt: old.lastReminderAt,
    remindCount: old.remindCount
  };

  try {
    await persistEvent(e);

    await notify(
      debtorId,
      currentUser().name + ' says they did not receive your ' +
      inr(shareFor(e, debtorId)) + ' for "' + e.name +
      '". Please check and pay again.',
      e.id
    );

  } catch (error) {
    reportFirestoreError(error, 'Could not update payment status.');
  }
}

async function sendReminder(eventId, debtorId) {
  var e = eventById(eventId);

  if (!e || payerOf(e) !== DB.me || statusOf(e, debtorId) !== 'pending') {
    return;
  }

  var p = e.pay[debtorId] || { status: 'pending' };

  if (p.lastReminderAt && Date.now() - p.lastReminderAt < REMIND_GAP) {
    toast(
      'You reminded ' + userById(debtorId).name + ' ' +
      ago(p.lastReminderAt) + '. Please wait a little before sending another.'
    );
    return;
  }

  p.lastReminderAt = Date.now();
  p.remindCount = (p.remindCount || 0) + 1;
  e.pay[debtorId] = p;

  try {
    await persistEvent(e);

    await notify(
      debtorId,
      'Reminder: you still owe ' +
      inr(shareFor(e, debtorId)) + ' to ' +
      currentUser().name + ' for "' + e.name + '".',
      e.id
    );

    toast('Reminder sent to ' + userById(debtorId).name);

  } catch (error) {
    reportFirestoreError(error, 'Could not send reminder.');
  }
}
// ---------- PART E: live Firestore listeners ----------

onAuthStateChanged(auth, async function (firebaseUser) {
  stopLiveListeners();

  if (!firebaseUser) {
    DB = { users: [], events: [], notes: [], me: null };
    render();
    return;
  }

  DB = {
    users: [],
    events: [],
    notes: [],
    me: firebaseUser.uid
  };

  state.view = 'home';

  try {
    // Listen for registered user profiles.
    profilesUnsub = onSnapshot(
      collection(db, 'users'),
      function (snapshot) {
        DB.users = snapshot.docs.map(function (item) {
          var profile = item.data();

          return {
            id: item.id,
            name: profile.name || 'User',
            upi: profile.upi || ''
          };
        });

        render();
      },
      function (error) {
        reportFirestoreError(error, 'Could not load user profiles.');
      }
    );

    // Listen for events in which the signed-in user is a member.
    var eventQuery = query(
      collection(db, 'events'),
      where('members', 'array-contains', firebaseUser.uid)
    );

    eventsUnsub = onSnapshot(
      eventQuery,
      function (snapshot) {
        DB.events = snapshot.docs.map(function (item) {
          var data = item.data();
          data.id = item.id;
          data.pay = data.pay || {};
          return data;
        }).sort(function (a, b) {
          return (b.createdAt || 0) - (a.createdAt || 0);
        });

        render();
      },
      function (error) {
        reportFirestoreError(error, 'Could not load shared events.');
      }
    );

    // Listen for notifications addressed to this user.
    var noteQuery = query(
      collection(db, 'notifications'),
      where('to', '==', firebaseUser.uid)
    );

    notesUnsub = onSnapshot(
      noteQuery,
      function (snapshot) {
        DB.notes = snapshot.docs.map(function (item) {
          var data = item.data();

          return {
            id: item.id,
            to: data.to,
            from: data.from,
            text: data.text,
            eventId: data.eventId,
            at: data.createdAt && data.createdAt.toMillis
              ? data.createdAt.toMillis()
              : Date.now(),
            read: !!data.read
          };
        }).sort(function (a, b) {
          return b.at - a.at;
        });

        render();
      },
      function (error) {
        reportFirestoreError(error, 'Could not load notifications.');
      }
    );

  } catch (error) {
    reportFirestoreError(error, 'Could not connect to Firestore.');
  }
});

// The existing HTML uses inline event handlers.
// ES modules need these functions attached to window.
Object.assign(window, {
  submitAuth,
  logout,
  setTab,
  toggleBell,
  markAllRead,
  enableAlerts,
  showNew,
  showHome,
  pctTotal,
  refreshSplit,
  addEvent,
  markPaid,
  confirmReceived,
  rejectClaim,
  sendReminder
});

// ---------- PART F: screens ----------

function authScreen() {
  var signup = state.tab === 'signup';

  return '<h1>SplitSettle</h1><p class="muted">Split bills. Settle up.</p>' +
    '<div class="card">' +
      '<div class="tabs">' +
        '<button class="' + (signup ? 'ghost' : '') +
          '" onclick="setTab(\'login\')">Log in</button>' +
        '<button class="' + (signup ? '' : 'ghost') +
          '" onclick="setTab(\'signup\')">Sign up</button>' +
      '</div>' +
      '<form onsubmit="submitAuth(event)">' +
        (signup ? '<label>Name</label><input name="name" required>' : '') +
        '<label>Email</label><input name="email" type="email" required>' +
        '<label>Password</label><input name="password" type="password" required>' +
        (signup
          ? '<label>UPI ID (people will pay you here)</label>' +
            '<input name="upi" required placeholder="name@bank">'
          : '') +
        '<div class="err">' + esc(state.err) + '</div>' +
        '<button style="width:100%">' +
          (signup ? 'Create account' : 'Log in') +
        '</button>' +
      '</form>' +
    '</div>';
}

// Notification panel.
function bellPanel() {
  var notes = myNotes().slice(0, 15);

  var canAsk = ('Notification' in window) &&
    Notification.permission === 'default';

  var list = notes.length
    ? notes.map(function (n) {
        return '<div class="note ' + (n.read ? '' : 'unread') + '">' +
          esc(n.text) +
          '<small>' + ago(n.at) + '</small>' +
        '</div>';
      }).join('')
    : '<p class="muted sub">No notifications yet.</p>';

  return '<div class="pop">' +
    '<div class="pophead"><b>Notifications</b>' +
      (unreadCount()
        ? '<button class="small ghost" onclick="markAllRead()">Mark all read</button>'
        : '') +
    '</div>' +
    (canAsk
      ? '<button class="small" style="width:100%;margin-bottom:8px" onclick="enableAlerts()">Turn on pop-up alerts</button>'
      : '') +
    list +
  '</div>';
}

// Top navigation bar.
function topBar(u) {
  var n = unreadCount();

  return '<div class="top">' +
    '<h1>SplitSettle</h1>' +
    '<div class="topr">' +
      '<span class="muted">' + esc(u.name) + '</span>' +
      '<span class="bellwrap">' +
        '<button class="ghost" onclick="toggleBell()" aria-label="Notifications">' +
          '🔔' +
          (n ? '<b class="badge">' + n + '</b>' : '') +
        '</button>' +
        (state.bell ? bellPanel() : '') +
      '</span>' +
      '<button class="ghost" onclick="logout()">Log out</button>' +
    '</div>' +
  '</div>';
}

function statusTag(s) {
  if (s === 'settled') return '<span class="tag ok">Paid</span>';
  if (s === 'claimed') return '<span class="tag">Awaiting confirmation</span>';
  return '<span class="tag">Pending</span>';
}

function payBlock(e) {
  var link = upiLink(e, DB.me);
  var payer = userById(payerOf(e));

  return '<div class="paybox">' +
    '<div>' +
      '<b>Pay ' + esc(payer.name) + ' ' +
        inr(shareFor(e, DB.me)) +
      '</b>' +
      '<p class="muted sub">UPI ID: ' + esc(payer.upi) + '</p>' +
      '<a class="btn" href="' + esc(link) + '">Pay with UPI</a> ' +
      '<button class="ghost" onclick="markPaid(\'' + e.id + '\')">I paid</button>' +
      '<p class="muted sub">After paying, click "I paid". ' +
        esc(payer.name) + ' then confirms receipt.</p>' +
    '</div>' +
    '<div class="qr" data-link="' + esc(link) + '"></div>' +
  '</div>';
}

function leaderboard(e) {
  var payer = userById(payerOf(e));
  var medals = ['🥇', '🥈', '🥉'];

  var done = debtorsOf(e)
    .filter(function (id) {
      return statusOf(e, id) === 'settled';
    })
    .sort(function (a, b) {
      return paidAt(e, a) - paidAt(e, b);
    });

  var rest = debtorsOf(e).filter(function (id) {
    return statusOf(e, id) !== 'settled';
  });

  var html =
    '<li class="top"><span>👑 <b>' + esc(payer.name) + '</b></span>' +
    '<span class="muted">Paid the bill · ' + inr(e.total) + '</span></li>';

  done.forEach(function (id, i) {
    var t = paidAt(e, id);
    var rank = i < 3 ? medals[i] : (i + 1) + '.';

    html += '<li><span>' + rank + ' <b>' +
      esc(userById(id).name) + '</b></span>' +
      '<span class="muted">' + timeText(t) + ' · ' +
      duration(t - e.createdAt) + ' after the event</span></li>';
  });

  rest.forEach(function (id) {
    var label = statusOf(e, id) === 'claimed'
      ? 'Awaiting confirmation'
      : 'Not paid yet';

    html += '<li class="waiting"><span>– ' +
      esc(userById(id).name) + '</span><span>' +
      label + '</span></li>';
  });

  return '<div class="lbhead">Leaderboard</div>' +
    '<ol class="lb">' + html + '</ol>';
}

function eventCard(e) {
  var payer = userById(payerOf(e));
  var iAmPayer = payerOf(e) === DB.me;

  var rows = debtorsOf(e).map(function (id) {
    var p = pctOf(e, id);
    var st = statusOf(e, id);
    var info = (e.pay && e.pay[id]) || {};
    var actions = '';

    if (iAmPayer && st === 'claimed') {
      actions =
        '<button class="small" onclick="confirmReceived(\'' +
        e.id + '\',\'' + id + '\')">Payment received</button>' +
        '<button class="small ghost" onclick="rejectClaim(\'' +
        e.id + '\',\'' + id + '\')">Not received</button>';
    }

    if (iAmPayer && st === 'pending') {
      actions =
        '<button class="small ghost" onclick="sendReminder(\'' +
        e.id + '\',\'' + id + '\')">Send reminder</button>';
    }

    var remNote =
      (iAmPayer && st === 'pending' && info.lastReminderAt)
        ? '<small class="muted remnote">Reminded ' +
          ago(info.lastReminderAt) + ' (' +
          info.remindCount + 'x)</small>'
        : '';

    return '<div><span>' +
      esc(userById(id).name) + ' owes ' +
      esc(payer.name) + ' <b>' +
      inr(shareFor(e, id)) + '</b>' +
      (p !== null
        ? ' <span class="muted">(' + p + '%)</span>'
        : '') +
      '</span>' +
      '<span class="rowact">' +
        statusTag(st) + actions +
      '</span>' +
      remNote +
    '</div>';
  }).join('');

  var headTag = isDone(e)
    ? '<span class="tag ok">Settled</span>'
    : '<span class="tag">' + inr(remainingOf(e)) + ' remaining</span>';

  var mine = '';

  if (iOwe(e) > 0) {
    mine = 'You owe ' + esc(payer.name) + ' ' + inr(iOwe(e));
  } else if (iAmOwed(e) > 0) {
    mine = 'You are owed ' + inr(iAmOwed(e));
  }

  var myStatus = iAmPayer ? null : statusOf(e, DB.me);
  var extra = '';

  if (myStatus === 'pending') {
    extra = payBlock(e);
  } else if (myStatus === 'claimed') {
    extra = '<div class="waitbox">You marked this as paid. Waiting for <b>' +
      esc(payer.name) +
      '</b> to confirm they received it.</div>';
  }

  var how = e.pct
    ? 'split by percentage'
    : inr(e.total / membersOf(e).length) + ' each';

  return '<div class="card eventbox" id="ev-' + e.id + '">' +
    '<div class="event"><b>' + esc(e.name) + '</b>' + headTag + '</div>' +
    '<div class="muted">' + esc(payer.name) + ' paid ' +
      inr(e.total) + ' · ' + how + ' · ' +
      membersOf(e).length + ' people</div>' +
    (mine ? '<p class="sub"><b>' + mine + '</b></p>' : '') +
    '<div class="owes">' + rows + '</div>' +
    extra +
    leaderboard(e) +
  '</div>';
}

// Reminder banners.
function banners(mine) {
  var html = '';

  mine.forEach(function (e) {
    var payer = userById(payerOf(e));

    if (payerOf(e) !== DB.me && statusOf(e, DB.me) === 'pending') {
      var info = (e.pay && e.pay[DB.me]) || {};

      html += '<a class="remind" href="#ev-' + e.id + '">' +
        '⏰ Reminder: you owe <b>' +
        inr(shareFor(e, DB.me)) + '</b> to ' +
        esc(payer.name) + ' for “' + esc(e.name) +
        '” · pending for ' +
        duration(Date.now() - e.createdAt) +
        (info.lastReminderAt
          ? ' · ' + esc(payer.name) + ' reminded you ' +
            ago(info.lastReminderAt)
          : '') +
      '</a>';
    }

    if (payerOf(e) === DB.me) {
      debtorsOf(e).forEach(function (id) {
        if (statusOf(e, id) === 'claimed') {
          html += '<a class="remind info" href="#ev-' + e.id + '">' +
            '🔔 <b>' + esc(userById(id).name) +
            '</b> says they paid ' +
            inr(shareFor(e, id)) + ' for “' +
            esc(e.name) +
            '”. Check your UPI app, then confirm.</a>';
        }
      });
    }
  });

  return html;
}

function homeScreen() {
  var u = currentUser();

  var mine = DB.events.filter(function (e) {
    return membersOf(e).indexOf(DB.me) >= 0;
  });

  var pending = mine.filter(function (e) {
    return !isDone(e);
  });

  var done = mine.filter(isDone);

  var totalOwe = 0;
  var totalOwed = 0;

  mine.forEach(function (e) {
    totalOwe += iOwe(e);
    totalOwed += iAmOwed(e);
  });

  var html =
    topBar(u) +
    '<div class="row"><h2>Dashboard</h2>' +
      '<button onclick="showNew()">+ New event</button></div>' +
    banners(mine) +
    '<div class="stats">' +
      '<div class="stat owe">You owe<strong>' +
        inr(totalOwe) + '</strong></div>' +
      '<div class="stat">You are owed<strong>' +
        inr(totalOwed) + '</strong></div>' +
    '</div>' +
    '<div class="row"><h2>Pending events</h2></div>' +
    (pending.length
      ? pending.map(eventCard).join('')
      : '<div class="card muted">Nothing pending. Click "+ New event" to start splitting a bill.</div>');

  if (done.length) {
    html += '<div class="row"><h2>Settled events</h2></div>' +
      done.map(eventCard).join('');
  }

  return html;
}

function newEventScreen() {
  var me = currentUser();

  var others = DB.users.filter(function (u) {
    return u.id !== DB.me;
  });

  if (others.length === 0) {
    return topBar(me) +
      '<div class="row"><h2>New event</h2></div>' +
      '<div class="card">No one else has an account yet. Log out, sign up your friends, then come back.<br><br>' +
        '<button class="ghost" onclick="showHome()">Back</button>' +
      '</div>';
  }

  var checks = others.map(function (u) {
    return '<label><input type="checkbox" name="person" value="' +
      u.id + '">' + esc(u.name) + '</label>';
  }).join('');

  var payerOptions =
    '<option value="' + me.id + '">Me (' +
    esc(me.name) + ')</option>' +
    others.map(function (u) {
      return '<option value="' + u.id + '">' +
        esc(u.name) + '</option>';
    }).join('');

  return topBar(me) +
    '<div class="row"><h2>New event</h2></div>' +
    '<form class="card" id="evform" onsubmit="addEvent(event)" onchange="refreshSplit(event)">' +
      '<label>Event name</label>' +
      '<input name="eventName" required placeholder="Goa trip dinner">' +
      '<label>Total amount (₹)</label>' +
      '<input name="total" type="number" min="1" step="0.01" required>' +
      '<label>Split with</label>' +
      '<div class="ppl">' + checks + '</div>' +
      '<label>Who paid the bill?</label>' +
      '<select name="payer">' + payerOptions + '</select>' +
      '<label>How to split?</label>' +
      '<select name="mode">' +
        '<option value="equal">Equally</option>' +
        '<option value="percent">By percentage</option>' +
      '</select>' +
      '<div id="pctbox" style="display:none"></div>' +
      '<div class="err" id="formerr"></div>' +
      '<button>Create event</button> ' +
      '<button type="button" class="ghost" onclick="showHome()">Cancel</button>' +
    '</form>';
}

function drawQRCodes() {
  if (typeof QRCode === 'undefined') return;

  document.querySelectorAll('.qr').forEach(function (box) {
    box.innerHTML = '';

    new QRCode(box, {
      text: box.dataset.link,
      width: 120,
      height: 120
    });
  });
}

// ---------- PART G: decide which screen to show ----------

function render() {
  var app = document.getElementById('app');

  if (!currentUser()) {
    app.innerHTML = authScreen();
    return;
  }

  app.innerHTML = state.view === 'new'
    ? newEventScreen()
    : homeScreen();

  drawQRCodes();
}

render();