import { dayMilliseconds, sampleTimeline } from "./model.js";

const count = new Intl.NumberFormat("en");
const date = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
});
const dayLabel = (day) => `${date.format(day * dayMilliseconds)} UTC`;

export function setupTimeline({ onChange, onSelectRepo }) {
    const $ = (id) => document.getElementById(id);
    const panel = $("timeline-panel"),
        range = $("timeline-scrubber"),
        play = $("timeline-play"),
        previous = $("timeline-prev"),
        next = $("timeline-next");
    let source = null,
        samples = sampleTimeline([]),
        index = 0,
        timer = null;

    const cutoff = () =>
        panel.open && samples.steps.length ? samples.steps[index].day : null;
    function stop() {
        if (timer !== null) clearInterval(timer);
        timer = null;
        play.textContent = "Play timeline";
        play.setAttribute("aria-pressed", "false");
    }
    function showStep() {
        const step = samples.steps[index];
        if (!step) {
            onChange(null);
            return;
        }
        range.value = String(index);
        const label = dayLabel(step.day);
        $("timeline-date").value = label;
        $("timeline-count").textContent =
            `${count.format(step.count)} on this day · ${count.format(step.cumulative)} of ${count.format(samples.dated)} dated samples`;
        range.setAttribute(
            "aria-valuetext",
            `${label}, ${count.format(step.cumulative)} of ${count.format(samples.dated)} dated samples`,
        );
        previous.disabled = index === 0;
        next.disabled = index === samples.steps.length - 1;

        const repos = document.createDocumentFragment();
        for (const { repo, count: commits } of step.repositories.slice(0, 6)) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = `${repo.name} · ${count.format(commits)}`;
            button.setAttribute(
                "aria-label",
                `Explore ${repo.name}, ${commits} samples on ${label}`,
            );
            button.addEventListener("click", () => {
                stop();
                onSelectRepo(repo);
            });
            repos.append(button);
        }
        if (step.repositories.length > 6) {
            const more = document.createElement("span");
            more.textContent = `+${count.format(step.repositories.length - 6)} other repositories`;
            repos.append(more);
        }
        $("timeline-repos").replaceChildren(repos);
        onChange(cutoff());
    }
    function seek(value) {
        stop();
        index = Math.max(0, Math.min(samples.steps.length - 1, value));
        showStep();
    }
    const stride = () => Math.max(1, Math.ceil(samples.steps.length / 120));

    play.addEventListener("click", () => {
        if (timer !== null) {
            stop();
            return;
        }
        if (samples.steps.length < 2) return;
        if (index === samples.steps.length - 1) {
            index = 0;
            showStep();
        }
        play.textContent = "Pause timeline";
        play.setAttribute("aria-pressed", "true");
        timer = setInterval(() => {
            index = Math.min(samples.steps.length - 1, index + stride());
            showStep();
            if (index === samples.steps.length - 1) stop();
        }, 400);
    });
    range.addEventListener("input", () => seek(Number(range.value)));
    previous.addEventListener("click", () => seek(index - 1));
    next.addEventListener("click", () => seek(index + 1));
    panel.addEventListener("toggle", () => {
        if (!panel.open) stop();
        onChange(cutoff());
    });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) stop();
    });
    window.addEventListener("pagehide", stop);

    function update(repos) {
        if (
            source &&
            source.size === repos.length &&
            repos.every((repo) => source.get(repo.full_name) === repo)
        )
            return;
        source = new Map(repos.map((repo) => [repo.full_name, repo]));
        stop();
        samples = sampleTimeline(repos);
        index = Math.max(0, samples.steps.length - 1);
        $("timeline-coverage").textContent =
            `${count.format(samples.dated)} dated samples · ${count.format(samples.steps.length)} days`;
        $("timeline-controls").hidden = !samples.steps.length;
        $("timeline-empty").hidden = Boolean(samples.steps.length);
        $("timeline-empty").textContent = samples.undated
            ? `No dated commit samples in this collection. ${count.format(samples.undated)} samples have no usable date.`
            : "No dated commit samples in this collection.";
        range.max = String(index);
        range.disabled = play.disabled = samples.steps.length < 2;
        $("timeline-start").textContent = samples.steps.length
            ? dayLabel(samples.steps[0].day)
            : "";
        $("timeline-end").textContent = samples.steps.length
            ? dayLabel(samples.steps.at(-1).day)
            : "";
        $("timeline-note").textContent =
            `Dated samples from ${count.format(samples.datedRepos)} of ${count.format(repos.length)} visible repositories. Bright leaves show samples through the selected UTC day; other leaves are muted. Only sampled days are shown, not complete commit history.${samples.undated ? ` ${count.format(samples.undated)} samples have no usable date.` : ""}${stride() > 1 ? ` Playback advances ${stride()} sample days at a time; scrub to any date.` : ""}`;
        showStep();
    }
    return { update, cutoff };
}
