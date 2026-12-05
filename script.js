// ===================================
// 1. GET HTML ELEMENTS
// ===================================

const createRoomBtn = document.getElementById("createRoom");
const joinRoomBtn = document.getElementById("joinRoom");

const roomCodeInput = document.getElementById("roomCode");

const homePage = document.getElementById("homePage");
const lobbyPage = document.getElementById("lobbyPage");

const displayRoomCode = document.getElementById("displayRoomCode");
const playersList = document.getElementById("playersList");
const playerCount = document.getElementById("playerCount");

const copyCodeBtn = document.getElementById("copyCode");
const leaveRoomBtn = document.getElementById("leaveRoom");

const hostMessage = document.getElementById("hostMessage");
const statusMessage = document.getElementById("statusMessage");

const COPY_LABEL = "نسخ رمز الغرفة";


// ===================================
// 2. CURRENT PLAYER AND ROOM
// ===================================

let currentRoom = null;
let currentPlayer = null;
let roomChannel = null;
let copyTimer = null;
let busy = false; // prevents double clicks


// ===================================
// 3. CREATE GUEST SESSION
// ===================================

async function createGuestSession() {

    const { data: sessionData, error: sessionError } =
        await supabaseClient.auth.getSession();

    if (sessionError) throw sessionError;

    if (sessionData.session) {
        return sessionData.session.user;
    }

    const { data, error } =
        await supabaseClient.auth.signInAnonymously();

    if (error) throw error;

    return data.user;
}


// ===================================
// 4. ASK FOR NICKNAME
// ===================================

function askNickname() {

    const nickname = prompt("شو اسمك؟ 😊");

    if (!nickname || !nickname.trim()) {
        return null;
    }

    if (nickname.trim().length > 20) {
        alert("الاسم لازم يكون أقل من 20 حرف!");
        return null;
    }

    return nickname.trim();
}


// ===================================
// 5. CREATE A ROOM
// ===================================

async function createRoom() {

    if (busy) return;

    const nickname = askNickname();
    if (!nickname) return;

    busy = true;

    try {

        statusMessage.textContent = "جاري إنشاء الغرفة...";

        await createGuestSession();

        const { data, error } = await supabaseClient.rpc(
            "create_room",
            { p_nickname: nickname }
        );

        if (error) throw error;

        currentRoom = { id: data.room_id, code: data.room_code };
        currentPlayer = { id: data.player_id, nickname: nickname };

        await openLobby();

        statusMessage.textContent = "";

    } catch (error) {

        console.error(error);

        statusMessage.textContent =
            "حدث خطأ أثناء إنشاء الغرفة: " + error.message;

    } finally {
        busy = false;
    }
}


// ===================================
// 6. JOIN AN EXISTING ROOM
// ===================================

async function joinRoom() {

    if (busy) return;

    const roomCode = roomCodeInput.value.trim().toUpperCase();

    if (!/^[A-Z0-9]{6}$/.test(roomCode)) {
        alert("أدخل رمز غرفة صحيح مكوّن من 6 أحرف أو أرقام");
        return;
    }

    const nickname = askNickname();
    if (!nickname) return;

    busy = true;

    try {

        statusMessage.textContent = "جاري الانضمام للغرفة...";

        await createGuestSession();

        const { data, error } = await supabaseClient.rpc(
            "join_room",
            { p_room_code: roomCode, p_nickname: nickname }
        );

        if (error) throw error;

        currentRoom = { id: data.room_id, code: data.room_code };
        currentPlayer = { id: data.player_id, nickname: nickname };

        await openLobby();

        statusMessage.textContent = "";

    } catch (error) {

        console.error(error);

        statusMessage.textContent =
            "تعذر الانضمام: " + error.message;

    } finally {
        busy = false;
    }
}


// ===================================
// 7. OPEN THE WAITING ROOM
// ===================================

async function openLobby() {

    homePage.hidden = true;
    lobbyPage.hidden = false;

    displayRoomCode.textContent = currentRoom.code;
    copyCodeBtn.textContent = COPY_LABEL;

    subscribeToPlayers();

    await loadPlayers();
}


// ===================================
// 8. LOAD PLAYERS
// ===================================

async function loadPlayers() {

    if (!currentRoom) return;

    const roomId = currentRoom.id;

    const { data, error } = await supabaseClient
        .from("players")
        .select("nickname, is_host")
        .eq("room_id", roomId)
        .order("joined_at", { ascending: true });

    if (error) throw error;

    // user may have left while the request was running
    if (!currentRoom || currentRoom.id !== roomId) return;

    playersList.innerHTML = "";

    data.forEach(player => {
        const li = document.createElement("li");
        li.textContent = player.nickname + (player.is_host ? " 👑" : "");
        playersList.appendChild(li);
    });

    playerCount.textContent = `عدد اللاعبين: ${data.length}`;

    hostMessage.textContent =
        currentPlayer.nickname + "، أنت داخل الغرفة! ❤️";
}


// ===================================
// 9. REALTIME: LIVE PLAYER LIST
// ===================================

function subscribeToPlayers() {

    unsubscribeFromPlayers();

    // No row filter on purpose: DELETE events can't be filtered by room_id.
    // RLS already limits events to rooms we belong to, and we just reload.
    roomChannel = supabaseClient
        .channel("room-" + currentRoom.id)
        .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "players" },
            () => {
                loadPlayers().catch(console.error);
            }
        )
        .subscribe();
}

function unsubscribeFromPlayers() {
    if (roomChannel) {
        supabaseClient.removeChannel(roomChannel);
        roomChannel = null;
    }
}


// ===================================
// 10. COPY ROOM CODE
// ===================================

copyCodeBtn.addEventListener("click", async () => {

    try {
        await navigator.clipboard.writeText(currentRoom.code);
        copyCodeBtn.textContent = "تم نسخ الرمز ✓";

        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => {
            copyCodeBtn.textContent = COPY_LABEL;
        }, 2000);

    } catch (error) {
        alert("تعذر نسخ الرمز. انسخه يدوياً: " + currentRoom.code);
    }

});


// ===================================
// 11. LEAVE THE ROOM
// ===================================

leaveRoomBtn.addEventListener("click", async () => {

    if (busy || !currentRoom) return;
    busy = true;

    const roomId = currentRoom.id;

    try {
        unsubscribeFromPlayers();

        const { error } = await supabaseClient.rpc(
            "leave_room",
            { p_room_id: roomId }
        );

        if (error) throw error;

    } catch (error) {
        console.error(error);
        // still go back home; the row can be cleaned up later
    } finally {
        busy = false;
    }

    currentRoom = null;
    currentPlayer = null;

    clearTimeout(copyTimer);
    copyCodeBtn.textContent = COPY_LABEL;

    lobbyPage.hidden = true;
    homePage.hidden = false;

    roomCodeInput.value = "";
    statusMessage.textContent = "";
    playersList.innerHTML = "";
});


// ===================================
// 12. BUTTON EVENTS
// ===================================

createRoomBtn.addEventListener("click", createRoom);

joinRoomBtn.addEventListener("click", joinRoom);