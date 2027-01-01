import initSqlJs, { type SqlValue } from "sql.js";
import sqlWasmUrl from "sql.js/dist/sql-wasm.wasm?url";

const STORAGE_DB_NAME = "canasta-scorekeeper";
const STORAGE_STORE_NAME = "sqlite";
const SQLITE_FILE_KEY = "games";

export type SavedPlayerScore = {
  sevenCanasta: boolean;
  wildCanasta: boolean;
  redCanastas: number;
  blackCanastas: number;
  redThrees: number;
  cardCount: number;
};

export type SavedPlayer = {
  name: string;
  scores: SavedPlayerScore[];
};

export type SavedGame = {
  id: number;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type GameSnapshot = {
  players: SavedPlayer[];
  selectedPlayer: number;
  selectedRound: number;
  draft: SavedPlayerScore;
  step: "players" | "scores" | "results";
};

export type LoadedGame = {
  game: SavedGame;
  snapshot: GameSnapshot;
};

let databasePromise: Promise<initSqlJs.Database> | undefined;
let persistenceQueue = Promise.resolve();

function openStorage(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(STORAGE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORAGE_STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open browser storage."));
  });
}

async function readSqliteFile(): Promise<Uint8Array | undefined> {
  const storage = await openStorage();
  return new Promise((resolve, reject) => {
    const transaction = storage.transaction(STORAGE_STORE_NAME, "readonly");
    const request = transaction.objectStore(STORAGE_STORE_NAME).get(SQLITE_FILE_KEY) as IDBRequest<
      Uint8Array | undefined
    >;
    request.onsuccess = () => {
      resolve(request.result);
      storage.close();
    };
    request.onerror = () => {
      reject(request.error ?? new Error("Could not read the saved games database."));
      storage.close();
    };
  });
}

async function writeSqliteFile(data: Uint8Array): Promise<void> {
  const storage = await openStorage();
  return new Promise((resolve, reject) => {
    const transaction = storage.transaction(STORAGE_STORE_NAME, "readwrite");
    transaction.objectStore(STORAGE_STORE_NAME).put(data, SQLITE_FILE_KEY);
    transaction.oncomplete = () => {
      storage.close();
      resolve();
    };
    transaction.onerror = () => {
      storage.close();
      reject(transaction.error ?? new Error("Could not save the games database."));
    };
    transaction.onabort = () => {
      storage.close();
      reject(transaction.error ?? new Error("Saving the games database was aborted."));
    };
  });
}

function persist(db: initSqlJs.Database): Promise<void> {
  const snapshot = db.export();
  const nextWrite = persistenceQueue.catch(() => undefined).then(() => writeSqliteFile(snapshot));
  persistenceQueue = nextWrite;
  return nextWrite;
}

async function getDatabase(): Promise<initSqlJs.Database> {
  if (!databasePromise) {
    databasePromise = (async () => {
      const SQL = await initSqlJs({ locateFile: () => sqlWasmUrl });
      const file = await readSqliteFile();
      const db = new SQL.Database(file);
      db.run(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS games (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS players (
          game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
          player_index INTEGER NOT NULL,
          name TEXT NOT NULL,
          PRIMARY KEY (game_id, player_index)
        );
        CREATE TABLE IF NOT EXISTS scores (
          game_id INTEGER NOT NULL,
          player_index INTEGER NOT NULL,
          round_index INTEGER NOT NULL,
          seven_canasta INTEGER NOT NULL,
          wild_canasta INTEGER NOT NULL,
          red_canastas INTEGER NOT NULL,
          black_canastas INTEGER NOT NULL,
          red_threes INTEGER NOT NULL,
          card_count INTEGER NOT NULL,
          PRIMARY KEY (game_id, player_index, round_index),
          FOREIGN KEY (game_id, player_index)
            REFERENCES players(game_id, player_index) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS game_state (
          game_id INTEGER PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
          selected_player INTEGER NOT NULL,
          selected_round INTEGER NOT NULL,
          draft TEXT NOT NULL,
          step TEXT NOT NULL
        );
      `);
      if (!file) await persist(db);
      return db;
    })();
  }

  return databasePromise;
}

function rows(db: initSqlJs.Database, sql: string, params?: SqlValue[]): SqlValue[][] {
  const result = db.exec(sql, params);
  return result[0]?.values ?? [];
}

function gameTitle(players: SavedPlayer[], createdAt: string): string {
  const date = new Date(createdAt).toLocaleDateString();
  return `${players.map((player) => player.name).join(" & ")} - ${date}`;
}

function scoreFromRow(values: SqlValue[]): SavedPlayerScore {
  return {
    sevenCanasta: Number(values[2]) === 1,
    wildCanasta: Number(values[3]) === 1,
    redCanastas: Number(values[4]),
    blackCanastas: Number(values[5]),
    redThrees: Number(values[6]),
    cardCount: Number(values[7]),
  };
}

function isScore(value: unknown): value is SavedPlayerScore {
  if (typeof value !== "object" || value === null) return false;
  const score = value as Record<string, unknown>;
  return (
    typeof score.sevenCanasta === "boolean" &&
    typeof score.wildCanasta === "boolean" &&
    typeof score.redCanastas === "number" &&
    typeof score.blackCanastas === "number" &&
    typeof score.redThrees === "number" &&
    typeof score.cardCount === "number"
  );
}

function readSnapshot(db: initSqlJs.Database, gameId: number): GameSnapshot {
  const players = rows(
    db,
    "SELECT player_index, name FROM players WHERE game_id = ? ORDER BY player_index",
    [gameId]
  ).map(([index, name]) => ({
    index: Number(index),
    player: { name: String(name), scores: [] as SavedPlayerScore[] },
  }));
  const scores = rows(
    db,
    `SELECT player_index, round_index, seven_canasta, wild_canasta,
      red_canastas, black_canastas, red_threes, card_count
      FROM scores WHERE game_id = ? ORDER BY player_index, round_index`,
    [gameId]
  );

  for (const score of scores) {
    const player = players.find(({ index }) => index === Number(score[0]))?.player;
    if (player) player.scores[Number(score[1])] = scoreFromRow(score);
  }

  const stateRow = rows(
    db,
    "SELECT selected_player, selected_round, draft, step FROM game_state WHERE game_id = ?",
    [gameId]
  )[0];
  const draftValue = stateRow ? JSON.parse(String(stateRow[2])) as unknown : null;
  const step = stateRow?.[3];
  return {
    players: players.map(({ player }) => player),
    selectedPlayer: stateRow ? Number(stateRow[0]) : 0,
    selectedRound: stateRow ? Number(stateRow[1]) : 0,
    draft: isScore(draftValue) ? draftValue : {
      sevenCanasta: false,
      wildCanasta: false,
      redCanastas: 0,
      blackCanastas: 0,
      redThrees: 0,
      cardCount: 0,
    },
    step: step === "scores" || step === "results" ? step : "players",
  };
}

export async function listSavedGames(): Promise<SavedGame[]> {
  const db = await getDatabase();
  return rows(
    db,
    "SELECT id, title, created_at, updated_at FROM games ORDER BY updated_at DESC, id DESC"
  ).map(([id, title, createdAt, updatedAt]) => ({
    id: Number(id),
    title: String(title),
    createdAt: String(createdAt),
    updatedAt: String(updatedAt),
  }));
}

export async function loadSavedGame(gameId: number): Promise<LoadedGame | null> {
  const db = await getDatabase();
  const gameRow = rows(
    db,
    "SELECT id, title, created_at, updated_at FROM games WHERE id = ?",
    [gameId]
  )[0];
  if (!gameRow) return null;

  return {
    game: {
      id: Number(gameRow[0]),
      title: String(gameRow[1]),
      createdAt: String(gameRow[2]),
      updatedAt: String(gameRow[3]),
    },
    snapshot: readSnapshot(db, gameId),
  };
}

export async function saveGameSnapshot(
  gameId: number | null,
  snapshot: GameSnapshot
): Promise<SavedGame> {
  const db = await getDatabase();
  const now = new Date().toISOString();
  let createdAt = now;

  if (gameId !== null) {
    const existing = rows(db, "SELECT created_at FROM games WHERE id = ?", [gameId])[0];
    if (!existing) throw new Error("The selected saved game could not be found.");
    createdAt = String(existing[0]);
  }

  const title = gameTitle(snapshot.players, createdAt);
  db.run("BEGIN TRANSACTION");
  try {
    if (gameId === null) {
      db.run(
        "INSERT INTO games (title, created_at, updated_at) VALUES (?, ?, ?)",
        [title, createdAt, now]
      );
      gameId = Number(rows(db, "SELECT last_insert_rowid()")[0]?.[0]);
    } else {
      db.run("UPDATE games SET title = ?, updated_at = ? WHERE id = ?", [title, now, gameId]);
    }

    db.run("DELETE FROM players WHERE game_id = ?", [gameId]);
    const playerInsert = db.prepare(
      "INSERT INTO players (game_id, player_index, name) VALUES (?, ?, ?)"
    );
    const scoreInsert = db.prepare(
      `INSERT INTO scores (
        game_id, player_index, round_index, seven_canasta, wild_canasta,
        red_canastas, black_canastas, red_threes, card_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    snapshot.players.forEach((player, playerIndex) => {
      playerInsert.run([gameId, playerIndex, player.name]);
      player.scores.forEach((score, roundIndex) => {
        if (!score) return;
        scoreInsert.run([
          gameId,
          playerIndex,
          roundIndex,
          score.sevenCanasta ? 1 : 0,
          score.wildCanasta ? 1 : 0,
          score.redCanastas,
          score.blackCanastas,
          score.redThrees,
          score.cardCount,
        ]);
      });
    });

    playerInsert.free();
    scoreInsert.free();
    db.run(
      `INSERT OR REPLACE INTO game_state
        (game_id, selected_player, selected_round, draft, step)
        VALUES (?, ?, ?, ?, ?)`,
      [
        gameId,
        snapshot.selectedPlayer,
        snapshot.selectedRound,
        JSON.stringify(snapshot.draft),
        snapshot.step,
      ]
    );
    db.run("COMMIT");
  } catch (error) {
    db.run("ROLLBACK");
    throw error;
  }

  await persist(db);
  const saved = rows(
    db,
    "SELECT id, title, created_at, updated_at FROM games WHERE id = ?",
    [gameId]
  )[0];
  return {
    id: Number(saved[0]),
    title: String(saved[1]),
    createdAt: String(saved[2]),
    updatedAt: String(saved[3]),
  };
}
