// Where lc-form is, for the tests that run its Python code. They are skipped when there is no Python for it (e.g. on GitHub's CI).
//   LC_FORM=<folder>        the lc-form checkout to compare with (default ~/Documents/lc-form), e.g. a branch not merged yet
//   LC_FORM_PYTHON=<file>   a Python that has pikepdf (default: <LC_FORM>/.venv, else ~/Documents/lc-form/.venv)
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const LC_FORM = process.env.LC_FORM ?? join(homedir(), "Documents/lc-form");
export const PY = [process.env.LC_FORM_PYTHON, join(LC_FORM, ".venv/bin/python"), join(homedir(), "Documents/lc-form/.venv/bin/python")]
  .find(p => p && existsSync(p));
