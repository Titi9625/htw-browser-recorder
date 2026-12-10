const RECORD = "moodle-sign-in";
const scope = new TextEncoder().encode("https://moodle.htw-berlin.de/login/index.php");

async function access(mode, operation) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("htw-recorder-settings", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("private");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("private", mode);
      const request = operation(transaction.objectStore("private"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error || new Error("The sign-in settings could not be saved."));
    });
  } finally {
    db.close();
  }
}

export async function saveMoodleSignIn(username, password) {
  if (!username.trim() || !password || username.length > 200 || password.length > 1024) {
    throw new Error("Enter both your HTW username and Moodle password.");
  }
  const key = await crypto.subtle.generateKey({name: "AES-GCM", length: 256}, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const algorithm = {name: "AES-GCM", iv, additionalData: scope};
  const encrypted = await crypto.subtle.encrypt(algorithm, key,
    new TextEncoder().encode(JSON.stringify({username: username.trim(), password})));
  await access("readwrite", store => store.put({iv, encrypted, key}, RECORD));
}

export async function hasMoodleSignIn() {
  return Boolean(await access("readonly", store => store.getKey(RECORD)));
}

export async function deleteMoodleSignIn() {
  await access("readwrite", store => store.delete(RECORD));
}

export async function readMoodleSignIn() {
  const data = await access("readonly", store => store.get(RECORD));
  if (!data) return null;
  const plain = await crypto.subtle.decrypt(
    {name: "AES-GCM", iv: data.iv, additionalData: scope}, data.key, data.encrypted);
  return JSON.parse(new TextDecoder().decode(plain));
}
