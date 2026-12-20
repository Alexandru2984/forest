import { validUser, summarizeProfile, comparisonLanguages } from "./model.js";
import { fetchProfileSnapshot, validToken } from "./github.js";

const count = new Intl.NumberFormat("en");
const date = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
});
const dateTime = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
});

function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}
function unavailable(cell) {
    const dash = node("span", "", "—");
    dash.setAttribute("aria-hidden", "true");
    cell.append(dash, node("span", "sr-only", "Unavailable"));
}
function comparisonTable(title, firstColumn, profiles) {
    const table = node("table", "compare-table");
    table.append(node("caption", "", title));
    const header = table.createTHead().insertRow();
    for (const text of [firstColumn, ...profiles.map((p) => `@${p.user}`)]) {
        const th = node("th", "", text);
        th.scope = "col";
        header.append(th);
    }
    return { table, body: table.createTBody() };
}
function metricRow(body, label) {
    const row = body.insertRow(),
        heading = node("th", "", label);
    heading.scope = "row";
    row.append(heading);
    return row;
}
function renderStatistics(container, profiles) {
    const { table, body } = comparisonTable(
        "Public repository statistics",
        "Metric",
        profiles,
    );
    for (const [label, value] of [
        ["Repositories retrieved", (s) => count.format(s.repos)],
        ["Stars received", (s) => count.format(s.stars)],
        ["Forks received", (s) => count.format(s.forks)],
        ["Forked repositories", (s) => count.format(s.forked)],
        ["Archived repositories", (s) => count.format(s.archived)],
        ["Known primary languages", (s) => count.format(s.languageCount)],
        [
            "Most recent push (UTC)",
            (s) => (s.latestPush ? date.format(s.latestPush) : "No date"),
        ],
    ]) {
        const row = metricRow(body, label);
        for (const profile of profiles) {
            const cell = row.insertCell();
            if (profile.summary) cell.textContent = value(profile.summary);
            else unavailable(cell);
        }
    }
    container.replaceChildren(table);
}
function renderLanguages(container, profiles) {
    const rows = comparisonLanguages(
        ...profiles.map((p) => p.summary?.languages || new Map()),
    );
    if (!rows.length) {
        container.replaceChildren(
            node("p", "hint", "No repository languages to compare."),
        );
        return;
    }
    const { table, body } = comparisonTable(
        "Primary languages (share of retrieved repositories)",
        "Language",
        profiles,
    );
    for (const entry of rows) {
        const row = metricRow(body, entry.language);
        profiles.forEach((profile, i) => {
            const cell = row.insertCell();
            if (!profile.summary) {
                unavailable(cell);
                return;
            }
            const total = entry.counts[i],
                percent = profile.summary.repos
                    ? (total / profile.summary.repos) * 100
                    : 0;
            cell.textContent = `${count.format(total)} (${Math.round(percent)}%)`;
            const bar = node("span", "compare-bar"),
                fill = node("span");
            bar.setAttribute("aria-hidden", "true");
            fill.style.width = `${percent}%`;
            bar.append(fill);
            cell.append(bar);
        });
    }
    container.replaceChildren(table);
}
function profileCard(profile, busy, explore) {
    const card = node("article", "compare-profile");
    card.dataset.profile = profile.user;
    const title = node("h3", "", `@${profile.user}`);
    card.append(title);
    if (profile.error) {
        card.append(node("p", "compare-error", profile.error));
        return card;
    }
    if (!profile.summary) {
        card.append(
            node(
                "p",
                "",
                profile.loading ? "Loading repositories…" : "Waiting to load…",
            ),
        );
        return card;
    }
    const { summary, meta } = profile;
    const link = node("a", "text-button", "GitHub ↗");
    link.href = `https://github.com/${profile.user}`;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", `View @${profile.user} on GitHub`);
    card.append(link);
    card.append(
        node(
            "p",
            "coverage-note",
            meta.truncated
                ? `${count.format(summary.repos)} repositories retrieved. Limit reached; this profile may have more.`
                : `${count.format(summary.repos)} public repositories retrieved.`,
        ),
    );
    const fetched = Date.parse(meta.fetchedAt);
    if (Number.isFinite(fetched))
        card.append(
            node(
                "p",
                "",
                `${meta.cache === "hit" ? "Cached snapshot" : "Fetched"} ${dateTime.format(fetched)} UTC`,
            ),
        );
    if (meta.remaining && /^\d+$/.test(meta.remaining))
        card.append(
            node(
                "p",
                "",
                `GitHub budget at fetch (estimated): ${count.format(Number(meta.remaining))}`,
            ),
        );
    const button = node("button", "button outline", "Explore forest");
    button.type = "button";
    button.disabled = busy;
    button.setAttribute("aria-label", `Explore @${profile.user}’s forest`);
    button.addEventListener("click", () => explore(profile.user));
    card.append(button);
    return card;
}

export function setupComparison({ currentUser, token, explore }) {
    const $ = (id) => document.getElementById(id);
    const dialog = $("compare-dialog"),
        form = $("compare-form"),
        inputs = [$("compare-left"), $("compare-right")],
        submit = $("compare-submit"),
        results = $("compare-results");
    let active = null;
    const status = (message, type = "") => {
        $("compare-status").textContent = message;
        $("compare-status").className = `status ${type}`;
    };
    const setBusy = (busy) => {
        for (const input of inputs) input.disabled = busy;
        submit.disabled = busy;
        form.setAttribute("aria-busy", String(busy));
    };
    const stop = () => {
        active?.abort();
        active = null;
        setBusy(false);
    };
    const render = (profiles, busy) => {
        $("compare-profiles").replaceChildren(
            ...profiles.map((p) =>
                profileCard(p, busy, (user) => {
                    dialog.close();
                    explore(user);
                }),
            ),
        );
        if (profiles.some((p) => p.summary)) {
            renderStatistics($("compare-stats"), profiles);
            renderLanguages($("compare-languages"), profiles);
        } else {
            $("compare-stats").replaceChildren();
            $("compare-languages").replaceChildren();
        }
        results.hidden = false;
    };

    $("compare-button").addEventListener("click", () => {
        stop();
        const user = currentUser();
        if (validUser(user)) inputs[0].value = user;
        if (inputs[0].value.toLowerCase() === inputs[1].value.toLowerCase())
            inputs[1].value = "";
        $("compare-token-note").hidden = !token();
        results.hidden = true;
        status("");
        dialog.showModal();
        (inputs[0].value ? inputs[1] : inputs[0]).focus();
    });
    dialog.addEventListener("close", stop);
    window.addEventListener("pagehide", stop);
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (active) return;
        const users = inputs.map((input) => input.value.trim());
        const invalid = users.findIndex((user) => !validUser(user));
        if (invalid !== -1) {
            status(
                "Enter a valid GitHub username using up to 39 letters, numbers or single hyphens.",
                "error",
            );
            inputs[invalid].focus();
            return;
        }
        if (users[0].toLowerCase() === users[1].toLowerCase()) {
            status("Choose two different GitHub usernames.", "error");
            inputs[1].focus();
            return;
        }
        const credential = token();
        if (!validToken(credential)) {
            status(
                "The optional API token has an invalid format. Close this comparison and clear or replace the token in the explorer.",
                "error",
            );
            return;
        }

        const request = new AbortController();
        active = request;
        setBusy(true);
        const profiles = users.map((user) => ({
            user,
            loading: false,
            summary: null,
            error: null,
        }));
        render(profiles, true);
        for (const profile of profiles) {
            const fetchController = new AbortController();
            const cancel = () => fetchController.abort();
            request.signal.addEventListener("abort", cancel, { once: true });
            const timeout = setTimeout(
                () => fetchController.abort("timeout"),
                35000,
            );
            profile.loading = true;
            status(
                `Loading public repositories for @${profile.user}…`,
                "loading",
            );
            render(profiles, true);
            try {
                const { repos, meta } = await fetchProfileSnapshot(
                    profile.user,
                    credential,
                    fetchController.signal,
                    true,
                );
                profile.summary = summarizeProfile(repos);
                profile.meta = meta;
            } catch (error) {
                profile.error = fetchController.signal.aborted
                    ? "The request took too long. Try comparing again."
                    : error.message;
            } finally {
                clearTimeout(timeout);
                request.signal.removeEventListener("abort", cancel);
                profile.loading = false;
            }
            if (active !== request) return;
            render(profiles, true);
        }
        active = null;
        setBusy(false);
        render(profiles, false);
        const loaded = profiles.filter((p) => p.summary).length;
        if (loaded === 2)
            status(
                "Comparison ready. Counts describe the retrieved public repositories.",
            );
        else
            status(
                loaded === 1
                    ? "One profile is unavailable. The available results are shown below; you can compare again to retry."
                    : "Both profiles are unavailable. Check the messages below and compare again to retry.",
                "error",
            );
    });
}
