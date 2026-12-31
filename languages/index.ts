import en from "./en.json" with { type: "json" };
import it from "./it.json" with { type: "json" };

const dictionaries = [en, it];

// Entries are literal strings. Keep spaces and stems intact for substring matches.
function alternatives(field) {
  return dictionaries.flatMap(dict => dict[field] ?? [])
    .map(term => term.replace(/[.*+?^{}$()|[\]\\]/g, "\\$&"))
    .join("|");
}

const pin = "(?:" + alternatives("pin") + ")\\b";
export const MARKED = new RegExp("^\\W*" + pin, "i");
export const SALIENT = new RegExp("\\b" + pin, "i");
export const TOPIC_SKIP = new Set(dictionaries.flatMap(dict => dict.topicSkip ?? []));
export const INIT_HINT = new RegExp(alternatives("init"), "i");
export const EXCERPT_HINT = new RegExp(alternatives("excerpt"), "i");
export const CANDIDATE_HINT = new RegExp(alternatives("candidate"), "i");

// Keep identifiers such as current-build and latest_cache out of the intent match.
const requestCue = field => new RegExp("(?<![\\p{L}\\p{M}\\p{N}_-])(?:" + alternatives(field) + ")(?![\\p{L}\\p{M}\\p{N}_-])", "iu");
const recent = requestCue("recallRecent");
const status = requestCue("recallStatus");
const original = requestCue("recallOriginal");
const historical = requestCue("recallHistory");

// A generic status question can refer to an earlier state. Only explicit
// references to both ends of a history call for a comparison.
export function recallIntent(text) {
  const latest = recent.test(text);
  if (!latest && !status.test(text)) return;
  if (original.test(text)) return latest ? "both" : undefined;
  if (!historical.test(text)) return "recent";
}

// The shared word tokenizer validates the captured subject and limits it to four terms.
const subject = "(?:(?:" + alternatives("taskLead") + ") ){0,2}(.+?)";
const reason = "(?: (?:" + alternatives("taskReason") + ") .+)?[.!]?$";
const blocked = alternatives("taskBlocked");
const done = alternatives("taskDone");
const passed = alternatives("taskPassed");
const cue = (...fields) => new RegExp("(?:^|\\s)(?:" + fields.map(alternatives).join("|") + ")(?=[\\s,.!:]|$)", "i");

export const TASK = {
  status: new RegExp("^(?:(?:" + alternatives("taskError") + "): )?" + subject +
    "(?: (?:" + alternatives("taskLink") + ") |: | (?=(?:" + blocked + ")))" +
    "(?:(" + blocked + ")" + reason + "|(" + done + ")(?:\\. [^.!]+ (?:" + passed + "))?[.!]?$|" +
    "(?:" + alternatives("taskOpen") + ")" + reason + ")", "i"),
  reopen: new RegExp("^(?:" + alternatives("taskReopen") + ") " + subject + reason, "i"),
  action: cue("taskReopen"),
  change: new RegExp(" (?:" + alternatives("taskChange") + ")$", "i"),
  skip: cue("taskSkip"),
  negative: cue("taskNegative", "taskError"),
  done: cue("taskDone"),
};
