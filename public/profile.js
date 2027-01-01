(function () {
  const isAdmin = window.location.pathname.startsWith('/admin');
  const myRole = isAdmin ? 'admin' : 'partner';
  const otherRole = isAdmin ? 'partner' : 'admin';

  let profiles = {
    partner: { name: 'প্রিয় মানুষ', avatar: null },
    admin: { name: 'আমাদের মনের কথা', avatar: null }
  };
  let lastProfileHash = '';

  const pendingFiles = { my: null, other: null };
  const removeFlags = { my: false, other: false };
  const previewUrls = { my: null, other: null };

  function authHeaders() {
    if (!isAdmin) return {};
    const pass = sessionStorage.getItem('adminPass');
    return pass ? { 'x-admin-password': pass } : {};
  }

  function isAppVisible() {
    const el = document.getElementById(isAdmin ? 'adminApp' : 'chatApp');
    return Boolean(el && getComputedStyle(el).display !== 'none');
  }

  function avatarUrl(filename) {
    return filename ? `/api/media/${encodeURIComponent(filename)}` : null;
  }

  // ১. প্রয়োজনীয় CSS ইনজেক্ট করা
  const style = document.createElement('style');
  style.textContent = `
    .pf-avatar-img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; display: block; }
    .pf-admin-header-wrap { display: flex; align-items: center; gap: 11px; }
    .pf-admin-avatar {
      width: 40px; height: 40px; border-radius: 50%; overflow: hidden; flex-shrink: 0;
      background: linear-gradient(135deg, #f78db5, #c887e8);
      display: flex; justify-content: center; align-items: center; font-size: 18px; color: #fff;
      cursor: pointer; border: 2px solid rgba(255,255,255,0.45);
    }
    .pf-sender-chip {
      display: inline-flex; align-items: center; gap: 6px; margin-bottom: 4px; padding-left: 4px;
      font-size: 12px; font-weight: 600; color: #7a5870;
    }
    .pf-mini-avatar {
      width: 22px; height: 22px; border-radius: 50%; overflow: hidden; flex-shrink: 0;
      background: linear-gradient(135deg, #f78db5, #c887e8);
      display: flex; justify-content: center; align-items: center; font-size: 11px; color: #fff;
    }
    .pf-modal {
      position: fixed; inset: 0; background: rgba(45, 22, 40, 0.55); backdrop-filter: blur(4px);
      display: none; justify-content: center; align-items: center; padding: 16px; z-index: 999;
    }
    .pf-modal.open { display: flex; }
    .pf-modal-card {
      width: 100%; max-width: 430px; max-height: 90dvh; overflow-y: auto;
      background: #fff; border-radius: 26px; padding: 22px;
      box-shadow: 0 22px 55px rgba(0,0,0,0.22); color: #3d2437;
    }
    .pf-modal-head {
      display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;
    }
    .pf-modal-head h3 { font-size: 18px; }
    .pf-close-x {
      border: none; background: #fdf0f7; color: #8c456b; width: 32px; height: 32px;
      border-radius: 50%; font-size: 18px; cursor: pointer;
    }
    .pf-section {
      background: #fdf6fa; border: 1.5px solid #f3dce8; border-radius: 18px;
      padding: 14px; margin-bottom: 12px;
    }
    .pf-section-title { font-size: 13.5px; font-weight: 700; color: #a83c72; margin-bottom: 10px; }
    .pf-row { display: flex; align-items: center; gap: 14px; }
    .pf-preview {
      width: 66px; height: 66px; border-radius: 50%; overflow: hidden; flex-shrink: 0;
      background: linear-gradient(135deg, #f78db5, #c887e8);
      display: flex; justify-content: center; align-items: center; font-size: 26px; color: #fff;
      border: 2.5px solid #fff; box-shadow: 0 4px 12px rgba(214,114,158,0.25); cursor: pointer;
    }
    .pf-fields { flex: 1; min-width: 0; }
    .pf-input {
      width: 100%; padding: 9px 12px; border-radius: 12px; border: 1.5px solid #e8cde0;
      background: #fff; font-size: 14.5px; outline: none; margin-bottom: 8px;
    }
    .pf-input:focus { border-color: #e86b9e; }
    .pf-photo-actions { display: flex; gap: 7px; flex-wrap: wrap; }
    .pf-btn-soft {
      border: none; padding: 6px 11px; border-radius: 10px; font-size: 12.5px; font-weight: 600;
      cursor: pointer; background: #ffe2ef; color: #b03a6d;
    }
    .pf-btn-del { background: #fde8e8; color: #b83232; }
    .pf-footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
    .pf-save-btn {
      padding: 10px 22px; border: none; border-radius: 14px;
      background: linear-gradient(135deg, #f06d9e, #c86dd7); color: #fff;
      font-size: 14.5px; font-weight: 600; cursor: pointer;
    }
    .pf-save-btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .pf-cancel-btn {
      padding: 10px 16px; border: none; border-radius: 14px;
      background: #eee4eb; color: #5c4355; font-size: 14px; font-weight: 600; cursor: pointer;
    }
  `;
  document.head.appendChild(style);

  // ২. হেডারে প্রোফাইল বাটন ও অ্যাভাটার বসানো
  function setupUI() {
    if (!isAdmin) {
      const actions = document.querySelector('.header-actions');
      if (actions && !document.getElementById('openProfileBtn')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'openProfileBtn';
        btn.className = 'pill-btn';
        btn.textContent = '👤 প্রোফাইল';
        btn.onclick = openModal;
        actions.insertBefore(btn, actions.lastElementChild);
      }
      const hdrAvatar = document.querySelector('.chat-header .avatar');
      if (hdrAvatar) {
        hdrAvatar.style.cursor = 'pointer';
        hdrAvatar.style.overflow = 'hidden';
        hdrAvatar.title = 'প্রোফাইল এডিট করো';
        hdrAvatar.onclick = openModal;
      }
    } else {
      const topTabs = document.querySelector('.top-tabs');
      if (topTabs && !document.getElementById('openProfileBtn')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = 'openProfileBtn';
        btn.className = 'top-tab';
        btn.textContent = '👤 প্রোফাইল';
        btn.onclick = openModal;
        topTabs.insertBefore(btn, topTabs.lastElementChild);
      }
      const topLeft = document.querySelector('.topbar-left');
      if (topLeft && !document.getElementById('adminHeaderAvatar')) {
        const wrap = document.createElement('div');
        wrap.className = 'pf-admin-header-wrap';
        const av = document.createElement('div');
        av.id = 'adminHeaderAvatar';
        av.className = 'pf-admin-avatar';
        av.textContent = '💖';
        av.title = 'প্রোফাইল এডিট করো';
        av.onclick = openModal;
        topLeft.parentNode.insertBefore(wrap, topLeft);
        wrap.appendChild(av);
        wrap.appendChild(topLeft);
      }
    }

    // ৩. প্রোফাইল এডিট মোডাল তৈরি
    if (!document.getElementById('pfModal')) {
      const modal = document.createElement('div');
      modal.id = 'pfModal';
      modal.className = 'pf-modal';
      modal.innerHTML = `
        <div class="pf-modal-card">
          <div class="pf-modal-head">
            <h3>✨ প্রোফাইল ও নাম পরিবর্তন</h3>
            <button type="button" class="pf-close-x" id="pfCloseBtn">×</button>
          </div>

          <div class="pf-section">
            <div class="pf-section-title">👤 আমার প্রোফাইল (নিজের)</div>
            <div class="pf-row">
              <div class="pf-preview" id="pfMyPreview">💖</div>
              <div class="pf-fields">
                <input type="text" id="pfMyName" class="pf-input" maxlength="30" placeholder="তোমার নাম লেখো..." />
                <input type="file" id="pfMyFile" accept="image/*" hidden />
                <div class="pf-photo-actions">
                  <label for="pfMyFile" class="pf-btn-soft">📸 ছবি দাও</label>
                  <button type="button" class="pf-btn-soft pf-btn-del" id="pfMyRemove">মুছো</button>
                </div>
              </div>
            </div>
          </div>

          <div class="pf-section">
            <div class="pf-section-title">💌 তার প্রোফাইল (অন্যজনের)</div>
            <div class="pf-row">
              <div class="pf-preview" id="pfOtherPreview">🤍</div>
              <div class="pf-fields">
                <input type="text" id="pfOtherName" class="pf-input" maxlength="30" placeholder="তার জন্য আদরের নাম লেখো..." />
                <input type="file" id="pfOtherFile" accept="image/*" hidden />
                <div class="pf-photo-actions">
                  <label for="pfOtherFile" class="pf-btn-soft">📸 ছবি দাও</label>
                  <button type="button" class="pf-btn-soft pf-btn-del" id="pfOtherRemove">মুছো</button>
                </div>
              </div>
            </div>
          </div>

          <div class="pf-footer">
            <button type="button" class="pf-cancel-btn" id="pfCancelBtn">বাতিল</button>
            <button type="button" class="pf-save-btn" id="pfSaveBtn">সেভ করো ✨</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
      document.getElementById('pfCloseBtn').onclick = closeModal;
      document.getElementById('pfCancelBtn').onclick = closeModal;
      document.getElementById('pfSaveBtn').onclick = saveProfiles;

      document.getElementById('pfMyPreview').onclick = () => document.getElementById('pfMyFile').click();
      document.getElementById('pfOtherPreview').onclick = () => document.getElementById('pfOtherFile').click();

      bindFileInput('pfMyFile', 'my', 'pfMyPreview', '💖');
      bindFileInput('pfOtherFile', 'other', 'pfOtherPreview', '🤍');

      document.getElementById('pfMyRemove').onclick = () => markRemove('my', 'pfMyPreview', '💖');
      document.getElementById('pfOtherRemove').onclick = () => markRemove('other', 'pfOtherPreview', '🤍');
    }
  }

  function setAvatarBox(el, imgUrl, fallbackEmoji) {
    if (!el) return;
    el.innerHTML = '';
    if (imgUrl) {
      const img = document.createElement('img');
      img.className = 'pf-avatar-img';
      img.src = imgUrl;
      img.alt = 'avatar';
      el.appendChild(img);
    } else {
      el.textContent = fallbackEmoji;
    }
  }

  function bindFileInput(inputId, key, previewId, fallback) {
    const input = document.getElementById(inputId);
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        alert('প্রোফাইল পিক ৫ MB-এর কম হতে হবে।');
        input.value = '';
        return;
      }
      if (previewUrls[key]) URL.revokeObjectURL(previewUrls[key]);
      previewUrls[key] = URL.createObjectURL(file);
      pendingFiles[key] = file;
      removeFlags[key] = false;
      setAvatarBox(document.getElementById(previewId), previewUrls[key], fallback);
      input.value = '';
    });
  }

  function markRemove(key, previewId, fallback) {
    if (previewUrls[key]) { URL.revokeObjectURL(previewUrls[key]); previewUrls[key] = null; }
    pendingFiles[key] = null;
    removeFlags[key] = true;
    setAvatarBox(document.getElementById(previewId), null, fallback);
  }

  function openModal() {
    pendingFiles.my = null; pendingFiles.other = null;
    removeFlags.my = false; removeFlags.other = false;

    const mine = profiles[myRole];
    const other = profiles[otherRole];

    document.getElementById('pfMyName').value = mine.name || '';
    document.getElementById('pfOtherName').value = other.name || '';
    setAvatarBox(document.getElementById('pfMyPreview'), avatarUrl(mine.avatar), '💖');
    setAvatarBox(document.getElementById('pfOtherPreview'), avatarUrl(other.avatar), '🤍');

    document.getElementById('pfModal').classList.add('open');
  }

  function closeModal() {
    ['my', 'other'].forEach(k => {
      if (previewUrls[k]) { URL.revokeObjectURL(previewUrls[k]); previewUrls[k] = null; }
      pendingFiles[k] = null;
    });
    document.getElementById('pfModal').classList.remove('open');
  }

  async function updateOne(role, name, file, removeAvatar) {
    const fd = new FormData();
    fd.append('name', name);
    if (file) fd.append('avatar', file);
    else if (removeAvatar) fd.append('removeAvatar', '1');

    const res = await fetch(`/api/profiles/${role}`, {
      method: 'POST',
      headers: authHeaders(),
      body: fd
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'আপডেট করতে সমস্যা হয়েছে।');
    }
    return res.json();
  }

  async function saveProfiles() {
    const saveBtn = document.getElementById('pfSaveBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'সেভ হচ্ছে...';

    try {
      const myName = document.getElementById('pfMyName').value.trim();
      const otherName = document.getElementById('pfOtherName').value.trim();

      let latest = null;
      latest = await updateOne(myRole, myName, pendingFiles.my, removeFlags.my);
      latest = await updateOne(otherRole, otherName, pendingFiles.other, removeFlags.other);

      if (latest && latest.profiles) {
        profiles = latest.profiles;
        lastProfileHash = JSON.stringify(profiles);
        applyProfilesToUI();
      }
      closeModal();
    } catch (err) {
      alert(err.message || 'সেভ করতে সমস্যা হয়েছে।');
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'সেভ করো ✨';
    }
  }

  // ৪. হেডার ও চ্যাট মেসেজে ছবি ও নাম অ্যাপ্লাই করা
  function decorateIncomingMessages() {
    const other = profiles[otherRole];
    const otherImg = avatarUrl(other.avatar);

    document.querySelectorAll('#chatBody .msg-row.theirs').forEach(row => {
      let chip = row.querySelector('.pf-sender-chip');
      if (!chip) {
        chip = document.createElement('div');
        chip.className = 'pf-sender-chip';
        chip.innerHTML = `<span class="pf-mini-avatar"></span><span class="pf-sender-name"></span>`;
        row.insertBefore(chip, row.firstChild);
      }
      setAvatarBox(chip.querySelector('.pf-mini-avatar'), otherImg, '💖');
      chip.querySelector('.pf-sender-name').textContent = other.name;
    });
  }

  function applyProfilesToUI() {
    const other = profiles[otherRole];
    const otherImg = avatarUrl(other.avatar);

    if (!isAdmin) {
      setAvatarBox(document.querySelector('.chat-header .avatar'), otherImg, '💖');
      const h1 = document.querySelector('.header-info h1');
      if (h1) h1.textContent = `${other.name} 💌`;
    } else {
      setAvatarBox(document.getElementById('adminHeaderAvatar'), otherImg, '💖');
      const h1 = document.querySelector('.topbar-left h1');
      if (h1) h1.textContent = `${other.name} 💌`;
    }

    decorateIncomingMessages();
  }

  async function fetchProfiles() {
    if (!isAppVisible()) return;
    try {
      const res = await fetch('/api/profiles', { headers: authHeaders() });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.profiles) return;

      const hash = JSON.stringify(data.profiles);
      if (hash !== lastProfileHash) {
        lastProfileHash = hash;
        profiles = data.profiles;
        applyProfilesToUI();
      }
    } catch {}
  }

  // শুরুতে সেটআপ ও লাইভ অবজারভার
  setupUI();

  const chatBody = document.getElementById('chatBody');
  if (chatBody) {
    new MutationObserver(() => decorateIncomingMessages()).observe(chatBody, { childList: true });
  }

  const appRoot = document.getElementById(isAdmin ? 'adminApp' : 'chatApp');
  if (appRoot) {
    new MutationObserver(() => {
      if (isAppVisible()) fetchProfiles();
    }).observe(appRoot, { attributes: true, attributeFilter: ['style'] });
  }

  fetchProfiles();
  setInterval(fetchProfiles, 4000);
})();