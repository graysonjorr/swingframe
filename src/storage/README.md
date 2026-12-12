# storage/

Local persistence. Everything stays on the device: there is no server and no account.

| File                           | What it does                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------- |
| [`db.ts`](db.ts)               | `SwingStore`: IndexedDB via [`idb`](https://github.com/jakearchibald/idb) (ISC). |
| [`landmarks.ts`](landmarks.ts) | Compact typed-array encoding of the athlete's per-frame landmarks.               |
| [`csv.ts`](csv.ts)             | One row per swing, every chain layer flattened, with a fixed column order.       |

## Object stores (DB version 1)

| Store       | Key       | Holds                                                                   |
| ----------- | --------- | ----------------------------------------------------------------------- |
| `players`   | `id`      | `Player`                                                                |
| `swings`    | `id`      | `SwingRecord`, indexed by `playerId` and `createdAt`                    |
| `landmarks` | `swingId` | `LandmarkBlob`: raw detected landmarks, about 1.3 MB per 5 s at 240 fps |

**Writes:**

- Every write is validated first.
- A swing and its landmark data are saved in one transaction.
- Deleting a player deletes all their swings and landmark data.

**Reads:**

- Every read is migrated to the current schema, then validated.
- `listSwings` skips a corrupt record and reports it, so one bad record can't break the list.

The landmark data is the athlete **as detected**, before gap filling and smoothing. That way any future change to the signal processing or metrics can be re-run without the original video, which is never stored.

## CSV export

- **Columns:** the template record defines them, so every export has the same header.
- **Metrics:** each one becomes two columns, `<path>` and `<path>_conf`.
- **Phases:** each one becomes `phase_<name>_ms` and `phase_<name>_source`.
- **Spreadsheet safety:** text that starts with `= + - @` gets an apostrophe prefix so spreadsheets don't run it as a formula. Numbers are left as they are.

## Known risk: browser storage eviction

Safari, including iPhone, can delete a site's IndexedDB data after **7 days without a visit**, unless the site has been added to the Home Screen. Other browsers can evict data when the device runs low on space. The UI step will mitigate this in three ways:

- request persistent storage (`navigator.storage.persist()`)
- suggest **Add to Home Screen** on iOS
- offer a one-tap **backup/restore** file alongside the CSV export
