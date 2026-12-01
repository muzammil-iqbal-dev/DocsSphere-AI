# DocSphereAI — DFA Review

No DFA file was found, and none was created or edited by this review.

Searched: the repository (excluding tool caches), `docs/`, `Final_UseCases_Document_Windows.docx`, `UseCaseDiagram.drawio`, `SequenceDiagram.drawio`, and `ClassDiagram.drawio`. The word “DFA” does not appear. The three diagrams are a use-case diagram, a sequence diagram, and a class diagram. The docx has no state diagram.

What does exist are two conflicting state vocabularies for a document, plus smaller enums for accounts, goals, and issues. This review treats the use-case status list as the intended document machine, checks it against the use-case flows, and records the class-diagram enum as a contradiction. The recommended machine at the end is a correction proposal. It does not replace `docs/00-overview.md` or `ClassDiagram.drawio`.

## 1. Verdict

| Model | Verdict |
|---|---|
| Use-case document statuses | Right vocabulary for the product. Not a complete DFA. Hidden and Deleted are mixed into the processing states. Several transitions are only implied. |
| `ProcessingStatus` on the class diagram | Not equivalent to the use cases. Missing Needs Review, Pending Sorting, Pending Index, and Ready. Uses different names. |
| Code `Doc.status` | Uses the use-case strings on sample data. New uploads stay in Processing. No transition function exists. |
| Account, goal, and issue enums | Each disagrees in spelling or in whether the enum exists at all. |

## 2. Use-case status list

From `docs/00-overview.md`, which matches the docx.

| State | Entered when |
|---|---|
| Processing | UC04 saved the original and started text reading |
| Needs Review | UC05 confidence stayed too low after the alternate OCR attempt |
| Pending Sorting | UC06 could not reach the AI |
| Pending Index | UC08 could not embed or could not reach the index |
| Failed | UC05 could not open the file |
| Ready | UC08 finished |
| Hidden / Deleted | Listed as statuses. UC25 and UC27 describe them as visibility outcomes |

There is no drawn start state and no drawn accept state. The practical start for a document is Processing, after a successful UC04. Ready is the success state for search. It is not terminal: UC07, UC11, hide, delete, and re-index can all follow.

Upload failure (UC04 step 5.a) does not create a document. That failure is outside the machine. Do not reuse Failed for a network upload error.

## 3. Transitions the use cases actually require

| From | On | To | Source |
|---|---|---|---|
| none | file stored | Processing | UC04 post-condition |
| Processing | file cannot be opened | Failed | UC05 2.a |
| Processing | no text, then alternate OCR still unreliable | Needs Review | UC05 4.a then 4.b |
| Processing | text stored | still Processing while UC06 runs | UC05 step 6. The overview’s definition of Processing includes sorting |
| Processing | AI unavailable | Pending Sorting | UC06 2.a |
| Pending Sorting | scheduled retry succeeds | continue UC06 | UC06 2.a |
| Processing | type unknown | stay in flow with category Uncategorized | UC06 3.a. This is not its own status |
| Processing | owner accepts or edits details | hand-off to UC08 | UC06 steps 7 and 7.a |
| Needs Review | owner saves a correction | UC06 then UC08, no second review | UC07 step 6 and UC06 7.b |
| UC08 in progress | embedding fails or index down | Pending Index | UC08 3.a and 4.a |
| Pending Index | scheduled retry succeeds | Ready, after links and checks | UC08 step 7 |
| Ready | owner hides | hidden from selected surfaces | UC25. Processing status is not said to change |
| Ready or Hidden | owner deletes | deleted area | UC27 |
| Hidden | unhide | previous visibility | UC26 |
| Deleted | restore | library again | UC28 |
| Deleted | two confirmations | removed | UC29. This is destruction, not a status |
| Failed | retry or upload again | Processing or a new document | UC05 2.a. The retry edge is named only as an offer |

Missing edges if this list is drawn as a DFA:

1. Retry from Pending Sorting and Pending Index has no failure edge that stays in the same state. A retry that fails again must remain Pending Sorting or Pending Index. That self-loop is implied and not written.
2. UC07 may be opened on a document that is not Needs Review (“or be opened by the Document Owner for editing”). From Ready, a text edit must re-enter sorting and indexing. The status during that re-entry is not named. Leaving the document Ready while UC06 runs would let UC12 search stale text.
3. UC11 edits details and must refresh expiry, goals, and canvas, and can extend into UC22. It does not say whether status returns to Processing. A date-only edit should not require OCR. A safe rule is: metadata edits stay Ready and trigger UC22; text edits take the UC07 path.
4. Failed has no path except the offered retry. There is no abandon state.
5. Uncategorized is a category, not a status. Drawing it as a state would be wrong.
6. Duplicate decisions (Keep Both, Replace Existing, Discard New) are not statuses. Discard New removes the new document. Replace Existing is a delete of the old one plus keeping the new one. Keep Both sets a related-document mark and must not flag the pair again.
7. Contradiction “Pending” in UC22 5.a is a flag status, not `Document` processing status. Using the same word as Pending Sorting or Pending Index would collide.

## 4. Hidden and Deleted are a second machine

The overview puts Hidden / Deleted in the same list as Processing and Ready. The use-case bodies do not. A hidden document is still stored, still counts for goals, and still counts for expiry reminders. A deleted document is restorable and is excluded from expiry. Those rules are impossible if Hidden replaces Ready, because goal progress requires a Ready document.

The code already separates them: `status`, `hidden`, and `deleted`. `effectiveStatus` only chooses a label. That split is the right model. The overview line should be read as a visibility note, not as two extra processing states.

Orthogonal flags:

| Flag | Library, search, assistant, canvas | Calendar | Expiry list | Expiry reminder | Goal match |
|---|---|---|---|---|---|
| hidden, not deleted | excluded by UC25 | excluded by UC25 | UC25 does not say to drop expiry tracking | still sent, UC25 | still counts, UC25 |
| deleted | excluded | excluded | excluded, UC27 | should stop, because expiry tracking is removed | item becomes missing |

Code differences to fix when the machine is implemented, not by editing this review into the app now:

- `calendarDocs` keeps hidden documents.
- Assistant citation does not look at `hidden` or `deleted`.
- Canvas links do not exist, so they cannot be removed.
- Hide and soft-delete do not confirm.

## 5. Class-diagram `ProcessingStatus`

Drawn values: `UPLOADED`, `EXTRACTED`, `CLASSIFIED`, `INDEXED`, `FAILED`.

| Class-diagram value | Closest use-case meaning | Problem |
|---|---|---|
| UPLOADED | moment after UC04, before OCR | Use case calls that moment Processing, and Processing continues through sorting |
| EXTRACTED | after UC05 | Not a published status. Next step is still inside Processing or Needs Review |
| CLASSIFIED | after UC06 | Not a published status. UC08 has not run, so the document is not Ready |
| INDEXED | Ready | Different name. Omits the canvas, expiry, and goal updates that UC08 requires before Ready |
| FAILED | Failed | Same idea, different token |
| — | Needs Review, Pending Sorting, Pending Index | Absent. The alternate flows cannot be represented |

This enum cannot be the document DFA. If both are kept, map them in one direction only:

| Use-case status | Internal pipeline mark, if a pipeline needs one |
|---|---|
| Processing | uploaded, then extracted, then classified, while the owner-facing status stays Processing |
| Needs Review | stop before classify |
| Pending Sorting | classify not finished |
| Pending Index | classify finished, index not finished |
| Ready | indexed and side effects done |
| Failed | failed |

Owner-facing strings stay the use-case strings. `INDEXED` must not be shown as a substitute for Ready.

## 6. Other enums that are not the document DFA

| Enum | Diagram | Use cases and code |
|---|---|---|
| AccountStatus | ACTIVE, SUSPENDED | Prose says Active and Suspended. Mongo stores `isSuspended` plus `role`. Demo accounts use Active and Suspended |
| GoalStatus | ACTIVE, COMPLETED, ARCHIVED | Use cases have no goal status. Code has no field. Completion is a percentage. Archived is unspecified |
| SourceType | UPLOAD, SCAN | Use cases also have Google Drive, Google Photos, and watched folder. Code stores neither enum |
| IssueStatus | OPEN, UNDER_REVIEW, RESOLVED | Use cases: New, In Progress, Resolved. Demo data uses the use-case words |

Account machine that the use cases do support:

```mermaid
stateDiagram-v2
  [*] --> Active : UC01 register or admin seed
  Active --> Active : UC02 password matches
  Active --> Suspended : UC31 confirm
  Suspended --> Suspended : UC02 refused
  Suspended --> Active : UC32 confirm
  Active --> LoggedOut : UC03 confirm
  Suspended --> LoggedOut : session ended by UC31
```

LoggedOut is a session fact, not an account status. The class diagram’s `AuthSession` (`isActive`, `terminate`) is the right place for it. That class is not implemented. UC31 says the system signs the owner out. With stateless JWT and no session store, suspend does not end an already issued token. That is a real gap in the account machine: after UC31, a token issued before suspension still verifies in `protect`, because `protect` does not reload `isSuspended`.

Initial and final states:

| Machine | Initial | Final |
|---|---|---|
| Account | No user record. Admin exists only after seed | No terminal account state. Suspended is reversible |
| Session | No token | Logout, or suspension once session revocation exists |
| Document processing | No document, then Processing after a successful save | Ready for success. Physical removal after UC29. Failed and the two Pending states are not final |
| Issue | New when a failure is recorded | Resolved is not final in the text. The admin can still be looking at it. No reopen transition is specified |
| Goal | Saved after the owner confirms the checklist | Deleted goal is removed. Completed is derived from 100 percent, not stored |

## 7. Diagram defects that affect the machine

| Location | Defect |
|---|---|
| `UseCaseDiagram.drawio` | UC07 → UC05 «extend» is drawn twice (same source and target). |
| `UseCaseDiagram.drawio` | UC07 «include» UC06 is required by the text and is not drawn. Without it, a correction never re-enters sorting. |
| `UseCaseDiagram.drawio` | UC21 «extend» UC08, and UC22 «extend» UC08 and UC11, are not drawn. |
| `SequenceDiagram.drawio` | Owner path A–G matches UC01–UC30’s order. Admin UC31–UC34 are absent except the login guard note. |
| `SequenceDiagram.drawio` | UC04 message omits Drive, Photos, and watched folder, which the use case specifies as alternate step 3. |
| `ClassDiagram.drawio` | `ProcessingStatus` cannot accept the use-case alphabet. |

## 8. Recommended document machine

Proposal only. Do not replace the overview or the class diagram until the product owner accepts it.

Processing states, mutually exclusive:

`Processing`, `Needs Review`, `Pending Sorting`, `Pending Index`, `Failed`, `Ready`.

Visibility, independent, mutually exclusive with each other:

`Active`, `Hidden`, `Deleted`.

A new document starts at `(Processing, Active)`.

```mermaid
stateDiagram-v2
  [*] --> Processing
  Processing --> Failed : file cannot be opened
  Failed --> Processing : retry
  Processing --> NeedsReview : text still unreliable
  Processing --> PendingSorting : AI unavailable
  PendingSorting --> PendingSorting : retry failed
  PendingSorting --> Indexing : retry classified
  Processing --> Indexing : text accepted
  NeedsReview --> Indexing : correction saved
  Indexing --> PendingIndex : embed or index failed
  PendingIndex --> PendingIndex : retry failed
  PendingIndex --> Ready : retry finished side effects
  Indexing --> Ready : index links expiry goals done
  Ready --> Indexing : extracted text edited
  Ready --> Ready : metadata edit UC11
```

`Indexing` in that figure is an internal step of UC08, not a new owner-facing status. If the UI must show something during UC08, keep showing Processing until Ready or Pending Index. The overview currently folds that work into Processing.

Visibility, from any processing state except when the file was never stored:

```mermaid
stateDiagram-v2
  [*] --> Active
  Active --> Hidden : UC25 confirm
  Hidden --> Active : UC26
  Active --> Deleted : UC27 confirm
  Hidden --> Deleted : UC27 confirm
  Deleted --> Active : UC28
  Deleted --> [*] : UC29 second confirm
```

Invariants:

- Search, assistant, and canvas read only `(Ready, Active)`.
- Library default reads `(any processing state, Active)`.
- Goals count `(Ready, Active or Hidden)` when the expiry date is absent or still in the future. Deleted never counts.
- Expiry reminders include Hidden and exclude Deleted.
- Calendar highlights follow UC25 and UC30 together: Active only, with a date.
- Pending Sorting, Pending Index, and Failed do not enter the vector index.
- Discard New and permanent delete leave the machine.

## 9. What was not changed

`ClassDiagram.drawio`, `SequenceDiagram.drawio`, `UseCaseDiagram.drawio`, the docx, and `docs/00-overview.md` were left as they are. The code was not given a new status enum.
