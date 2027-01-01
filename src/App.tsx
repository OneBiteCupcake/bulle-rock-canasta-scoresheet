import { useEffect, useRef, useState } from "react";
import {
  listSavedGames,
  loadSavedGame,
  saveGameSnapshot,
  type GameSnapshot,
  type SavedGame,
} from "./gameStorage";

const MAX_ROUNDS = 4;

type PlayerScore = {
  sevenCanasta: boolean;
  wildCanasta: boolean;
  redCanastas: number;
  blackCanastas: number;
  redThrees: number;
  cardCount: number;
};

type Player = {
  name: string;
  scores: PlayerScore[];
};

const emptyScore = (): PlayerScore => ({
  sevenCanasta: false,
  wildCanasta: false,
  redCanastas: 0,
  blackCanastas: 0,
  redThrees: 0,
  cardCount: 0,
});

function roundTotal(score: PlayerScore): number {
  return (
    (score.sevenCanasta ? 2000 : 0) +
    (score.wildCanasta ? 1500 : 0) +
    score.redCanastas * 500 +
    score.blackCanastas * 300 +
    score.redThrees * 100 +
    score.cardCount
  );
}

function cumulativeTotal(player: Player, roundIndex: number): number {
  return player.scores
    .slice(0, roundIndex + 1)
    .reduce((sum, score) => sum + roundTotal(score), 0);
}

function hasAllRounds(player: Player): boolean {
  return Array.from({ length: MAX_ROUNDS }, (_, roundIndex) => player.scores[roundIndex]).every(Boolean);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function App() {
  const [step, setStep] = useState<"count" | "names" | "players" | "scores" | "results">("count");
  const [playerCount, setPlayerCount] = useState(4);
  const [names, setNames] = useState<string[]>(() =>
    Array.from({ length: playerCount }, () => "")
  );
  const [players, setPlayers] = useState<Player[]>([]);
  const [selectedPlayer, setSelectedPlayer] = useState(0);
  const [selectedRound, setSelectedRound] = useState(0);
  const [draft, setDraft] = useState<PlayerScore>(emptyScore());
  const [savedGames, setSavedGames] = useState<SavedGame[]>([]);
  const [selectedSavedGameId, setSelectedSavedGameId] = useState("");
  const [activeGameId, setActiveGameId] = useState<number | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [saveStatus, setSaveStatus] = useState("Loading saved games...");
  const [saveError, setSaveError] = useState("");
  const saveSequence = useRef(0);

  useEffect(() => {
    let active = true;
    listSavedGames()
      .then((games) => {
        if (!active) return;
        setSavedGames(games);
        setSaveStatus("");
      })
      .catch((error: unknown) => {
        if (!active) return;
        setSaveError(`Could not load saved games: ${getErrorMessage(error)}`);
        setSaveStatus("");
      })
      .finally(() => {
        if (active) setStorageReady(true);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!storageReady || activeGameId === null || players.length === 0) return;

    const sequence = ++saveSequence.current;
    const snapshot: GameSnapshot = {
      players,
      selectedPlayer,
      selectedRound,
      draft,
      step: step === "scores" || step === "results" ? step : "players",
    };
    void saveGameSnapshot(activeGameId, snapshot)
      .then((game) => {
        if (sequence !== saveSequence.current) return;
        setSaveError("");
        setSavedGames((old) =>
          [game, ...old.filter((savedGame) => savedGame.id !== game.id)]
            .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
        );
        setSaveStatus("Saved automatically");
      })
      .catch((error: unknown) => {
        if (sequence !== saveSequence.current) return;
        setSaveError(`Automatic save failed: ${getErrorMessage(error)}`);
        setSaveStatus("");
      });
  }, [activeGameId, draft, players, selectedPlayer, selectedRound, step, storageReady]);

  const setCount = (value: number) => {
    const count = Math.max(2, Math.min(12, value || 1));
    setPlayerCount(count);
    setNames((old) => Array.from({ length: count }, (_, i) => old[i] ?? ""));
  };

  const startNewGame = () => {
    setActiveGameId(null);
    setSelectedSavedGameId("");
    setPlayers([]);
    setNames(Array.from({ length: playerCount }, () => ""));
    setSelectedPlayer(0);
    setSelectedRound(0);
    setDraft(emptyScore());
    setSaveError("");
    setSaveStatus("");
    setStep("names");
  };

  const loadGameSelection = async (value: string) => {
    if (!value) {
      setSelectedSavedGameId("");
      return;
    }

    setSaveError("");
    setSaveStatus("Loading saved game...");
    try {
      const loaded = await loadSavedGame(Number(value));
      if (!loaded) throw new Error("The selected saved game could not be found.");
      const loadedPlayers = loaded.snapshot.players;
      setSelectedSavedGameId(value);
      setActiveGameId(loaded.game.id);
      setPlayers(loadedPlayers);
      setNames(loadedPlayers.map((player) => player.name));
      setPlayerCount(loadedPlayers.length);
      setSelectedPlayer(Math.min(loaded.snapshot.selectedPlayer, loadedPlayers.length - 1));
      setSelectedRound(Math.min(loaded.snapshot.selectedRound, MAX_ROUNDS - 1));
      setDraft(loaded.snapshot.draft);
      setStep(loaded.snapshot.step);
      setSaveStatus("Saved game loaded");
    } catch (error) {
      setSaveError(`Could not load the selected game: ${getErrorMessage(error)}`);
      setSaveStatus("");
    }
  };

  const createPlayers = async () => {
    if (names.some((name) => !name.trim())) return;
    const newPlayers = names.map((name, index) => ({
      name: name.trim(),
      scores: players[index]?.scores ?? [],
    }));
    const snapshot: GameSnapshot = {
      players: newPlayers,
      selectedPlayer: 0,
      selectedRound: 0,
      draft: emptyScore(),
      step: "players",
    };
    setSaveError("");
    setSaveStatus("Saving game...");
    try {
      const savedGame = await saveGameSnapshot(activeGameId, snapshot);
      setPlayers(newPlayers);
      setActiveGameId(savedGame.id);
      setSelectedSavedGameId(String(savedGame.id));
      setSavedGames((old) =>
        [savedGame, ...old.filter((game) => game.id !== savedGame.id)]
          .sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
      );
      setSelectedPlayer(0);
      setSelectedRound(0);
      setDraft(emptyScore());
      setStep("players");
      setSaveStatus("Saved automatically");
    } catch (error) {
      setSaveError(`Could not save the game: ${getErrorMessage(error)}`);
      setSaveStatus("");
    }
  };

  const openScoreEntry = (playerIndex: number, roundIndex: number) => {
    const existing = players[playerIndex].scores[roundIndex];
    setSelectedPlayer(playerIndex);
    setSelectedRound(roundIndex);
    setDraft(existing ? { ...existing } : emptyScore());
    setStep("scores");
  };

  const saveScore = () => {
    if (draft.cardCount % 5 !== 0) return;

    const updatedPlayers = players.map((player, index) => {
      if (index !== selectedPlayer) return player;
      const scores = [...player.scores];
      scores[selectedRound] = draft;
      return { ...player, scores };
    });
    setPlayers(updatedPlayers);

    if (updatedPlayers.length > 0 && updatedPlayers.every(hasAllRounds)) {
      setStep("results");
    } else if (selectedPlayer === players.length - 1) {
      if (selectedRound < MAX_ROUNDS - 1) {
        setSelectedRound((round) => round + 1);
      }
      setSelectedPlayer(0);
      setDraft(emptyScore());
      setStep("players");
    } else {
      setSelectedPlayer((player) => player + 1);
      setDraft(emptyScore());
      setStep("players");
    }
  };

  const numberField = (
    label: string,
    key: "redCanastas" | "blackCanastas" | "redThrees" | "cardCount"
  ) => (
    <label key={key} className="field">
      <span>{label}</span>
      <input
        type="number"
        min="0"
        step={key === "cardCount" ? 5 : 1}
        value={draft[key]}
        aria-invalid={key === "cardCount" && draft.cardCount % 5 !== 0}
        style={
          key === "cardCount" && draft.cardCount % 5 !== 0
            ? { borderColor: "#c62828" }
            : undefined
        }
        onChange={(event) =>
          setDraft({ ...draft, [key]: Math.max(0, Number(event.target.value) || 0) })
        }
      />
      {key === "cardCount" && draft.cardCount % 5 !== 0 && (
        <span role="alert" style={{ color: "#c62828", fontWeight: 600 }}>
          Card count must be a multiple of 5.
        </span>
      )}
    </label>
  );

  const allRoundsComplete = players.length > 0 && players.every(hasAllRounds);
  const resultsReady = allRoundsComplete;

  const winners = resultsReady
    ? (() => {
        const totals = players.map((player) => cumulativeTotal(player, MAX_ROUNDS - 1));
        const high = Math.max(...totals);
        return players.filter((_, index) => totals[index] === high);
      })()
    : [];

  return (
    <main className="app">
      <style>{`
        :root { font-family: Inter, system-ui, sans-serif; color: #183153; background: #f4f7fb; }
        * { box-sizing: border-box; }
        body { margin: 0; }
        .app { min-height: 100vh; padding: 32px 20px; background: linear-gradient(135deg, #edf6ff, #f8f5ff); }
        .card { max-width: 980px; margin: 0 auto; padding: 28px; border-radius: 18px; background: white; box-shadow: 0 12px 35px rgba(45, 76, 130, .12); }
        h1 { margin: 0 0 22px; text-align: center; }
        h2 { margin-top: 0; }
        .center { max-width: 480px; }
        .field { display: grid; gap: 7px; font-weight: 700; }
        input[type="number"], input[type="text"] { width: 100%; border: 1px solid #cbd6e4; border-radius: 9px; padding: 11px 12px; font-size: 16px; }
        select { width: 100%; border: 1px solid #cbd6e4; border-radius: 9px; padding: 11px 12px; font-size: 16px; color: #183153; background: white; color-scheme: light; }
        select option { color: #183153; background: white; }
        .name-list { display: grid; gap: 12px; margin-bottom: 20px; }
        button { border: 0; border-radius: 9px; background: #4968df; color: white; padding: 11px 16px; font-weight: 800; cursor: pointer; }
        button:disabled { cursor: not-allowed; opacity: .45; }
        .primary { width: 100%; }
        .player-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }
        .player-card { border: 1px solid #dde5ef; border-radius: 12px; padding: 16px; }
        .player-card h3 { margin: 0 0 12px; }
        .round-buttons { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
        .round-button { background: #eef2ff; color: #3754bd; }
        .round-button.complete { background: #daf7e5; color: #18733a; }
        .score-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
        .toggle { display: flex; align-items: center; justify-content: space-between; padding: 11px 12px; border: 1px solid #cbd6e4; border-radius: 9px; }
        .toggle input { width: 20px; height: 20px; }
        .actions { display: flex; gap: 10px; margin-top: 22px; }
        .secondary { background: #e8edf5; color: #40516b; }
        .table-wrap { overflow-x: auto; }
        table { width: 100%; border-collapse: collapse; }
        th, td { border: 1px solid #dde5ef; padding: 10px; text-align: center; }
        th { background: #eef3fb; }
        th:first-child, td:first-child { text-align: left; }
        .winner { margin: 0 0 20px; padding: 14px; border-radius: 10px; background: #fff5cf; text-align: center; font-size: 20px; font-weight: 900; }
        @media (max-width: 600px) { .card { padding: 18px; } .score-grid { grid-template-columns: 1fr; } }
      `}</style>

      {saveError ? (
        <p role="alert" style={{ maxWidth: 980, margin: "0 auto 16px", color: "#c62828", fontWeight: 700 }}>
          {saveError}
        </p>
      ) : saveStatus ? (
        <p role="status" style={{ maxWidth: 980, margin: "0 auto 16px", textAlign: "center" }}>
          {saveStatus}
        </p>
      ) : null}

      {step === "count" && (
        <section className="card center">
          <h1>Hand and Foot Scoresheet</h1>
          <label className="field">
            <span>Load a saved game</span>
            <select
              value={selectedSavedGameId}
              disabled={!storageReady || savedGames.length === 0}
              onChange={(event) => void loadGameSelection(event.target.value)}
            >
              <option value="">Select a saved game...</option>
              {savedGames.map((game) => (
                <option key={game.id} value={game.id}>{game.title}</option>
              ))}
            </select>
          </label>
          <p style={{ margin: "8px 0 20px", fontSize: 13, textAlign: "center" }}>
            Saved games are stored in this browser and are not shared across devices.
          </p>
          <label className="field">
            <span>Players in a new game</span>
            <input
              type="number"
              min="1"
              max="12"
              value={playerCount}
              onChange={(event) => setCount(Number(event.target.value))}
            />
          </label>
          <div style={{ height: 16 }} />
          <button className="primary" disabled={!storageReady} onClick={startNewGame}>
            Start New Game
          </button>
          {savedGames.length === 0 && storageReady && !saveError && (
            <p style={{ textAlign: "center" }}>No saved games yet.</p>
          )}
          <div className="table-wrap" style={{ marginTop: 24 }}>
            <table>
              <thead>
                <tr>
                  <th>Scoring</th>
                  <th>Points</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Pure 7 book</td><td>2000</td></tr>
                <tr><td>Wild book (Jokers and Deuces)</td><td>1500</td></tr>
                <tr><td>Clean books</td><td>500</td></tr>
                <tr><td>Dirty books</td><td>300</td></tr>
                <tr><td>Red 3's</td><td>100</td></tr>
              </tbody>
            </table>
          </div>
          <div className="table-wrap" style={{ marginTop: 16 }}>
            <table>
              <thead>
                <tr>
                  <th>Card</th>
                  <th>Count</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Jokers</td><td>50</td></tr>
                <tr><td>Aces/Deuces</td><td>20</td></tr>
                <tr><td>8 - king</td><td>10</td></tr>
                <tr><td>4 - 7</td><td>5</td></tr>
              </tbody>
            </table>
          </div>
          <div className="player-card" style={{ marginTop: 16, textAlign: "left" }}>
            <p>Red threes are -300 if caught in hand or foot.</p>
            <p>Black threes are -100 if caught in hand or foot.</p>
          </div>
        </section>
      )}

      {step === "names" && (
        <section className="card center">
          <button
            className="secondary"
            style={{ marginBottom: 16 }}
            onClick={() => setStep("count")}
          >
            Back to Player Count
          </button>
          <h1>Player Names</h1>
          <div className="name-list">
            {names.map((name, index) => (
              <label className="field" key={index}>
                <span>Player {index + 1}</span>
                <input
                  type="text"
                  value={name}
                  placeholder={`Player ${index + 1} name`}
                  onChange={(event) =>
                    setNames((old) => old.map((item, i) => (i === index ? event.target.value : item)))
                  }
                />
              </label>
            ))}
          </div>
          <button className="primary" disabled={names.some((name) => !name.trim())} onClick={createPlayers}>Start Game</button>
        </section>
      )}

      {step === "players" && (
        <section className="card">
          <button
            className="secondary"
            style={{ marginBottom: 16 }}
            onClick={() => {
              setNames(players.map((player) => player.name));
              setStep("names");
            }}
          >
            Back to Player Names
          </button>
          <h1>Enter Scores</h1>
          <div className="player-grid">
            {players.map((player, playerIndex) => {
              const nextRound = Array.from({ length: MAX_ROUNDS }, (_, roundIndex) => roundIndex)
                .find((roundIndex) => !player.scores[roundIndex]) ?? 0;
              const currentScore = player.scores.reduce((sum, score) => sum + roundTotal(score), 0);

              return (
                <article className="player-card" key={player.name}>
                  <h3>{player.name}</h3>
                  <p>
                    {player.scores.filter(Boolean).length} of {MAX_ROUNDS} rounds complete
                  </p>
                  <button
                    className="primary"
                    onClick={() => openScoreEntry(playerIndex, nextRound)}
                  >
                    Enter Scores
                  </button>
                  <div className="round-buttons" style={{ marginTop: 8 }}>
                    {Array.from({ length: MAX_ROUNDS }, (_, roundIndex) => (
                      <button
                        className={`round-button ${player.scores[roundIndex] ? "complete" : ""}`}
                        key={roundIndex}
                        disabled={player.scores.slice(0, roundIndex).filter(Boolean).length < roundIndex}
                        onClick={() => openScoreEntry(playerIndex, roundIndex)}
                      >
                        {player.scores[roundIndex]
                          ? `✓ Round ${roundIndex + 1}: ${roundTotal(player.scores[roundIndex])} pts`
                          : `Round ${roundIndex + 1}`}
                      </button>
                    ))}
                  </div>
                  <p>Current score: {currentScore}</p>
                </article>
              );
            })}
          </div>
          {allRoundsComplete && (
            <button className="primary" style={{ marginTop: 18 }} onClick={() => setStep("results")}>View Results</button>
          )}
        </section>
      )}

      {step === "scores" && (
        <section className="card center">
          <h1>{players[selectedPlayer].name} — Round {selectedRound + 1}</h1>
          <div className="score-grid">
            <label className="toggle">
              <span>7's Canasta <small>(2,000)</small></span>
              <input
                type="checkbox"
                checked={draft.sevenCanasta}
                onChange={(event) => setDraft({ ...draft, sevenCanasta: event.target.checked })}
              />
            </label>
            <label className="toggle">
              <span>Wild Canasta <small>(1,500)</small></span>
              <input
                type="checkbox"
                checked={draft.wildCanasta}
                onChange={(event) => setDraft({ ...draft, wildCanasta: event.target.checked })}
              />
            </label>
            {numberField("Number of red canastas (500 each)", "redCanastas")}
            {numberField("Number of black canastas (300 each)", "blackCanastas")}
            {numberField("Number of red 3's (100 each)", "redThrees")}
            {numberField("Card count", "cardCount")}
          </div>
          <p style={{ marginTop: 18, fontWeight: 800 }}>
            Round total: {roundTotal(draft)} points
          </p>
          <div className="actions">
            <button className="secondary" onClick={() => setStep("players")}>Cancel</button>
            <button style={{ flex: 1 }} disabled={draft.cardCount % 5 !== 0} onClick={saveScore}>
              Save Round
            </button>
          </div>
        </section>
      )}

      {step === "results" && (
        <section className="card">
          <h1>Results</h1>
          {winners.length > 0 && (
            <div className="winner">
              {winners.length === 1
                ? `Winner: ${winners[0].name} — ${cumulativeTotal(winners[0], MAX_ROUNDS - 1)} points`
                : `Tie: ${winners.map((player) => player.name).join(", ")} — ${cumulativeTotal(winners[0], MAX_ROUNDS - 1)} points`}
            </div>
          )}
          {players.map((player) => (
            <div className="table-wrap" key={player.name} style={{ marginBottom: 24 }}>
              <h2 style={{ color: "#001eff", fontWeight: 900 }}>{player.name}</h2>
              <table>
                <thead>
                  <tr>
                    <th>Category</th>
                    {Array.from({ length: MAX_ROUNDS }, (_, roundIndex) => (
                      <th key={roundIndex}>Round {roundIndex + 1}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    ["7's Canasta", (score: PlayerScore) => score.sevenCanasta ? "Yes — 2,000" : "No"],
                    ["Wild Canasta", (score: PlayerScore) => score.wildCanasta ? "Yes — 1,500" : "No"],
                    ["Red Canastas", (score: PlayerScore) => `${score.redCanastas} — ${score.redCanastas * 500} pts`],
                    ["Black Canastas", (score: PlayerScore) => `${score.blackCanastas} — ${score.blackCanastas * 300} pts`],
                    ["Red 3's", (score: PlayerScore) => `${score.redThrees} — ${score.redThrees * 100} pts`],
                    ["Card Count", (score: PlayerScore) => `${score.cardCount}`],
                    ["Round Total", (score: PlayerScore) => `${roundTotal(score)} pts`],
                  ].map(([label, value]) => (
                    <tr key={String(label)}>
                      <td><strong>{String(label)}</strong></td>
                      {Array.from({ length: MAX_ROUNDS }, (_, roundIndex) => (
                        <td key={roundIndex}>
                          {player.scores[roundIndex]
                            ? (value as (score: PlayerScore) => string)(player.scores[roundIndex])
                            : "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <td><strong>Total with Previous Rounds</strong></td>
                    {Array.from({ length: MAX_ROUNDS }, (_, roundIndex) => (
                      <td key={roundIndex}>
                        {player.scores[roundIndex]
                          ? `${cumulativeTotal(player, roundIndex)} pts`
                          : "—"}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
          <button className="primary" style={{ marginTop: 18 }} onClick={() => setStep("players")}>Back to Score Entry</button>
        </section>
      )}
    </main>
  );
}
