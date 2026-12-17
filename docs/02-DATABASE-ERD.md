# RydeHaul — Improved ERD and Database Design

This file gives the improved Entity Relationship Diagram (ERD), the data dictionary, normalization notes,
and the mapping from the prototype's `db.json` to the MySQL design in `database/schema.sql`.

---

## 1. What an ERD is (quick review)

An ERD is a drawing of the database:
- **Entity** = a table (a thing we store, like USERS or BOOKINGS).
- **Attribute** = a column/field (like name, plate, total).
- **Relationship** = how two entities connect (like one owner has many vehicles).
- **Cardinality** = how many rows can connect:
  - `1 : 1` = one row connects to one row (booking ↔ contract)
  - `1 : N` = one row connects to many rows (one owner → many vehicles)
  - `M : N` = many rows connect to many rows (usually solved with a middle table)

---

## 2. Why the old design needed improvement

Before, the prototype stored everything as separate lists in one JSON file. The data worked, but the
relationships were only in code, not in a database design. The weak points were:

| Old weak point | Improvement now |
|---|---|
| Renter ID info (status, reviewer, time) was mixed inside the user record | Separate `RENTER_VERIFICATIONS` entity (1:1 with a renter) |
| ID photo and selfie were one field | Explicit `id_file`, `selfie_file`, MIME type, reviewer, reviewed time |
| OR/CR did not exist as data | Separate `VEHICLE_DOCUMENTS` entity (OR and CR rows per vehicle) |
| Contract was just two fields inside a booking | Separate `CONTRACTS` entity (1:1) with terms version + SHA-256 hash |
| Payment was inside the booking | Separate `PAYMENTS` entity with method, amount, status, reference |
| Return check was inside the booking | Separate `INSPECTIONS` entity (1:1) with inspector |
| No driver profile for with-driver bookings | Separate `DRIVERS` entity with encrypted license, status, and reviewer |
| No record of who did what | `AUDIT_LOGS` entity |
| No privacy consent record | `consent_version`, `consent_at` on USERS |
| Free-text fields could hold anything | Proper data types, `ENUM` values, `CHECK` constraints, `FOREIGN KEY`s, indexes |

---

## 3. The improved ERD

Open this in VS Code (Markdown preview) or paste it into https://mermaid.live to see the diagram.
The same tables are written as SQL in `database/schema.sql`.

```mermaid
erDiagram
    USERS ||--o| RENTER_VERIFICATIONS : "renter submits"
    USERS |o--o{ RENTER_VERIFICATIONS : "admin reviews"
    USERS ||--o{ DRIVERS : "owns driver profiles"
    USERS |o--o{ DRIVERS : "reviews (owner or admin)"
    DRIVERS |o--o{ BOOKINGS : "assigned to with-driver bookings"
    USERS ||--o{ VEHICLES : "owns"
    USERS ||--o{ BOOKINGS : "books as renter"
    USERS ||--o{ EXPENSES : "pays"
    USERS ||--o{ REVIEWS : "writes / receives"
    USERS ||--o{ ALERTS : "receives as owner"
    USERS ||--o{ INSPECTIONS : "inspects"
    USERS |o--o{ AUDIT_LOGS : "performs"
    VEHICLES ||--o{ VEHICLE_DOCUMENTS : "has OR and CR"
    VEHICLES ||--o{ BOOKINGS : "is booked in"
    VEHICLES ||--o{ MAINTENANCE_LOGS : "has service history"
    VEHICLES ||--o{ ALERTS : "raises"
    BOOKINGS ||--|| CONTRACTS : "has one signed contract"
    BOOKINGS ||--o{ PAYMENTS : "has payment"
    BOOKINGS ||--o| INSPECTIONS : "has one return check"
    BOOKINGS ||--o{ LOCATIONS : "records GPS trail"
    BOOKINGS |o--o{ ALERTS : "can raise"
    BOOKINGS ||--o{ REVIEWS : "gets two reviews"

    USERS {
        string user_id PK
        string name
        string email
        string phone
        string password_hash
        string role "renter | owner | admin"
        string consent_version
        datetime consent_at
        datetime created_at
    }
    RENTER_VERIFICATIONS {
        string user_id PK "FK to users, one per renter"
        string status "none | pending | verified | rejected"
        string id_file
        string selfie_file
        datetime submitted_at
        string reviewed_by "FK to users (admin)"
        datetime reviewed_at
    }
    DRIVERS {
        string driver_id PK
        string owner_id "FK to users"
        string name
        string phone
        string license_no
        string license_file
        string license_mime
        string status "pending | verified | rejected"
        string reviewed_by "FK to users (owner or admin)"
        string reviewed_by_role "owner | admin"
        datetime reviewed_at
    }
    VEHICLES {
        string vehicle_id PK
        string owner_id "FK to users"
        string name
        string type
        string plate "UNIQUE"
        int seats
        decimal rate_per_day
        decimal rate_per_km
        string status "available | rented | maintenance"
        string docs_status "none | pending | verified | rejected"
        int mileage
        int last_service_km
        int service_every_km
        decimal geofence_km
    }
    VEHICLE_DOCUMENTS {
        string doc_id PK
        string vehicle_id "FK to vehicles"
        string doc_type "OR | CR"
        string file_name
        string mime
        datetime uploaded_at
    }
    BOOKINGS {
        string booking_id PK
        string renter_id "FK to users"
        string vehicle_id "FK to vehicles"
        string service
        string drive_option "self-drive | with-driver"
        string driver_id "FK to drivers, required for with-driver"
        date start_date
        date end_date
        string pickup_label
        decimal pickup_lat
        decimal pickup_lng
        string dropoff_label
        decimal dropoff_lat
        decimal dropoff_lng
        int days
        decimal distance_km
        decimal rental
        decimal distance_fee
        decimal deposit
        decimal total
        string status "pending | approved | rejected | active | completed | cancelled"
        datetime started_at
        datetime completed_at
    }
    CONTRACTS {
        string contract_id PK
        string booking_id "FK to bookings, UNIQUE"
        string terms_version
        string signed_name
        datetime signed_at
        string contract_hash "SHA-256"
    }
    PAYMENTS {
        string payment_id PK
        string booking_id "FK to bookings"
        string method "gcash | maya | card | cash"
        decimal amount
        string status
        string reference_no
        datetime paid_at
    }
    INSPECTIONS {
        string inspection_id PK
        string booking_id "FK to bookings, UNIQUE"
        int mileage
        string fuel
        string damage "none | minor | major"
        decimal damage_charge
        decimal refund
        string notes
        string inspected_by "FK to users (owner)"
        datetime inspected_at
    }
    LOCATIONS {
        long location_id PK
        string booking_id "FK to bookings"
        decimal lat
        decimal lng
        datetime recorded_at
    }
    ALERTS {
        string alert_id PK
        string booking_id "FK to bookings, nullable"
        string vehicle_id "FK to vehicles"
        string owner_id "FK to users"
        string type "geofence | service"
        string message
        bool is_read
        datetime created_at
    }
    MAINTENANCE_LOGS {
        string maintenance_id PK
        string vehicle_id "FK to vehicles"
        string note
        decimal cost
        int mileage
        datetime serviced_at
    }
    EXPENSES {
        string expense_id PK
        string owner_id "FK to users"
        string label
        decimal amount
        datetime spent_at
    }
    REVIEWS {
        string review_id PK
        string booking_id "FK to bookings"
        string from_user_id "FK to users"
        string to_user_id "FK to users"
        int rating "1 to 5"
        string comment
        datetime created_at
    }
    AUDIT_LOGS {
        long audit_id PK
        string user_id "FK to users, nullable"
        string action
        string entity_type
        string entity_id
        string details
        string ip_address
        datetime created_at
    }
```

> Note: the second line from USERS to RENTER_VERIFICATIONS shows `reviewed_by` (the admin who
> checked the ID). The second line from USERS to DRIVERS shows `reviewed_by` (the owner or admin who
> verified the license).

---

## 4. Entities in plain words

| # | Entity | What it represents |
|---|---|---|
| 1 | **USERS** | Every account: renter, owner, admin. Stores login and contact info and the privacy consent. |
| 2 | **RENTER_VERIFICATIONS** | The ID + selfie check of a renter. One row per renter. Stores file names, status, and which admin reviewed it. |
| 2b | **DRIVERS** | Driver profiles owned by an owner for with-driver bookings. Stores license number, encrypted license file, status, and who verified it (owner or admin). |
| 3 | **VEHICLES** | Vehicles of an owner. Stores rates, plate, status, mileage, service rules, geofence size, and OR/CR status. |
| 4 | **VEHICLE_DOCUMENTS** | The actual OR and CR photo records of a vehicle (two rows: OR, CR). |
| 5 | **BOOKINGS** | A rental transaction: who, which vehicle, service, self-drive or with driver, dates, route, price, status. |
| 6 | **CONTRACTS** | The signed rental contract of one booking, with SHA-256 fingerprint to detect edits. |
| 7 | **PAYMENTS** | The payment record of a booking (simulated in the prototype). |
| 8 | **INSPECTIONS** | The return check: mileage, fuel, damage, damage charge, deposit refund, who inspected. |
| 9 | **LOCATIONS** | GPS points recorded while a rental is active (the trip trail). |
| 10 | **ALERTS** | Geofence (off-route) alerts and maintenance reminders for the owner. |
| 11 | **MAINTENANCE_LOGS** | Service history of each vehicle (oil change, repair, cost, mileage). |
| 12 | **EXPENSES** | Other owner costs (fuel, registration, etc.). |
| 13 | **REVIEWS** | Ratings after a completed rental (renter → owner, owner → renter). |
| 14 | **AUDIT_LOGS** | Who did what and when, for security and accountability. |

---

## 5. Relationships and cardinality

| Relationship | Cardinality | In words |
|---|---|---|
| USERS → RENTER_VERIFICATIONS | 1 : 0..1 | One renter has at most one verification record; it is reviewed by one admin (USERS) |
| USERS → VEHICLES | 1 : N | One owner can have many vehicles; one vehicle belongs to one owner |
| USERS → DRIVERS | 1 : N | One owner adds many driver profiles; each profile is reviewed by one owner or admin (USERS) |
| DRIVERS → BOOKINGS | 1 : N (optional) | A verified driver can be assigned to many with-driver bookings; self-drive bookings have no driver |
| VEHICLES → VEHICLE_DOCUMENTS | 1 : N (2) | One vehicle has two document rows: OR and CR (unique per type) |
| USERS → BOOKINGS | 1 : N | One renter makes many bookings |
| VEHICLES → BOOKINGS | 1 : N | One vehicle can be booked many times (not at the same dates) |
| BOOKINGS → CONTRACTS | 1 : 1 | Each booking has exactly one signed contract |
| BOOKINGS → PAYMENTS | 1 : N | A booking can have one or more payment records (prototype: one) |
| BOOKINGS → INSPECTIONS | 1 : 0..1 | A booking gets one return inspection when completed |
| BOOKINGS → LOCATIONS | 1 : N | An active booking receives many GPS points |
| BOOKINGS → ALERTS | 1 : N | A booking can raise many alerts (geofence with cooldown) |
| VEHICLES → ALERTS | 1 : N | Alerts are also linked to the vehicle and its owner |
| VEHICLES → MAINTENANCE_LOGS | 1 : N | A vehicle has many service records |
| USERS → EXPENSES | 1 : N | An owner records many expenses |
| BOOKINGS → REVIEWS | 1 : N (up to 2) | Each side writes one review per booking; unique (booking_id, from_user_id) |
| USERS → AUDIT_LOGS | 1 : N | A user performs many audited actions |

### Why some things are separate entities (not columns in BOOKINGS)

- **CONTRACTS** is 1:1 with bookings, but it holds sensitive legal proof. Keeping it separate makes it easy
  to protect, to hash, and to show only to the right people. It also removes nullable contract columns from
  bookings that are not signed yet.
- **INSPECTIONS** exists only after a return. Making it a separate 1:1 table avoids many empty columns
  in active/pending bookings.
- **PAYMENTS** is separate because a booking may have several payments (deposit, balance, refund) in the
  future. One payment today = one row.
- **LOCATIONS** grows fast (many points per trip), so it has its own table and index.
- **RENTER_VERIFICATIONS** is separate because only renters need it, and it stores reviewer + time.
- **DRIVERS** is separate because a driver is a person with a license and a verification status. A booking only
  needs a pointer to the driver (`driver_id`). The prototype also saves `driverName` on the booking as a snapshot,
  so the booking card still shows the right name if the driver profile is edited later.

---

## 6. Data dictionary (main fields)

Exact SQL types, constraints, and indexes are in `database/schema.sql`.

### USERS
| Field | Key | Notes |
|---|---|---|
| user_id | PK | String like `u_a1b2c3d4e5` |
| name | | 2–80 characters |
| email | UNIQUE | Lowercased before save |
| phone | | Optional, max 20 characters |
| password_hash | | scrypt `salt:hash`; never returned to the browser |
| role | | `renter`, `owner`, `admin` |
| consent_version, consent_at | | Proof that the user accepted the privacy notice |

### RENTER_VERIFICATIONS
| Field | Key | Notes |
|---|---|---|
| user_id | PK, FK → USERS | One row per renter |
| status | | `none`, `pending`, `verified`, `rejected` |
| id_file, id_mime | | Encrypted ID photo file name + MIME type |
| selfie_file, selfie_mime | | Encrypted selfie photo |
| submitted_at | | When the renter uploaded |
| reviewed_by | FK → USERS | Admin who checked |
| reviewed_at, remarks | | When checked and optional note |

### DRIVERS
| Field | Key | Notes |
|---|---|---|
| driver_id | PK | String like `d_a1b2c3d4e5` |
| owner_id | FK → USERS | Owner who manages this driver |
| name, phone, license_no | | Driver details; license number is saved in uppercase |
| license_file, license_mime | | Encrypted license photo file name + MIME type |
| status | | `pending`, `verified`, `rejected` |
| reviewed_by | FK → USERS | Owner or admin who checked the license |
| reviewed_by_role | | `owner` or `admin` |
| reviewed_at, created_at | | Timestamps |

### VEHICLES
| Field | Key | Notes |
|---|---|---|
| vehicle_id | PK | |
| owner_id | FK → USERS | Owner of the vehicle |
| name, type, plate | | `plate` is UNIQUE |
| seats | | Number of seats |
| rate_per_day, rate_per_km | | DECIMAL pesos, must be > 0 |
| status | | `available`, `rented`, `maintenance` |
| docs_status | | `none`, `pending`, `verified`, `rejected` |
| mileage, last_service_km, service_every_km | | For service reminders |
| geofence_km | | Safe distance from route (default 15) |

### VEHICLE_DOCUMENTS
| Field | Key | Notes |
|---|---|---|
| doc_id | PK | |
| vehicle_id | FK → VEHICLES | |
| doc_type | | `OR` or `CR`; UNIQUE with vehicle_id |
| file_name, mime, uploaded_at | | Encrypted file name only |

### BOOKINGS
| Field | Key | Notes |
|---|---|---|
| booking_id | PK | |
| renter_id | FK → USERS | Who books |
| vehicle_id | FK → VEHICLES | What is booked |
| service | | Moving / Hauling / Travel |
| drive_option | | `self-drive` or `with-driver` |
| start_date, end_date | | Return date >= start date |
| pickup_label, pickup_lat, pickup_lng | | Start place |
| dropoff_label, dropoff_lat, dropoff_lng | | End place |
| days, distance_km | | From quote formula |
| rental, distance_fee, deposit, total | | Money breakdown |
| status | | `pending`, `approved`, `rejected`, `active`, `completed`, `cancelled` |
| created_at, started_at, completed_at | | Timeline of the rental |

### CONTRACTS
| Field | Key | Notes |
|---|---|---|
| contract_id | PK | |
| booking_id | FK → BOOKINGS, UNIQUE | One contract per booking |
| terms_version | | Which contract text version the renter signed |
| signed_name | | Typed full name |
| signed_at | | Timestamp |
| contract_hash | | SHA-256 of terms + signature; any edit changes it |

### PAYMENTS
| Field | Key | Notes |
|---|---|---|
| payment_id | PK | |
| booking_id | FK → BOOKINGS | |
| method | | `gcash`, `maya`, `card`, `cash` |
| amount | | Total paid |
| status | | `paid` or `pay on pickup` (simulated) |
| reference_no, paid_at | | `SIM-XXXXXX` in the prototype |

### INSPECTIONS
| Field | Key | Notes |
|---|---|---|
| inspection_id | PK | |
| booking_id | FK → BOOKINGS, UNIQUE | One per completed booking |
| mileage | | Must be >= vehicle mileage |
| fuel | | Full, 3/4, 1/2, 1/4, Empty |
| damage | | `none`, `minor`, `major` |
| damage_charge | | 0 to deposit only (capped in code) |
| refund | | deposit - damage_charge |
| notes, inspected_by, inspected_at | | Details of the return |

### LOCATIONS
| Field | Key | Notes |
|---|---|---|
| location_id | PK (auto number) | Big table, numeric key is faster |
| booking_id | FK → BOOKINGS | |
| lat, lng | | GPS coordinates |
| recorded_at | | Index with booking_id for fast trail lookup |

### ALERTS
| Field | Key | Notes |
|---|---|---|
| alert_id | PK | |
| booking_id | FK → BOOKINGS (nullable) | Null for service reminders |
| vehicle_id | FK → VEHICLES | |
| owner_id | FK → USERS | Who receives the alert |
| type | | `geofence` or `service` |
| message, is_read, created_at | | Shown on the Live map alerts list |

### MAINTENANCE_LOGS, EXPENSES, REVIEWS, AUDIT_LOGS
| Entity | Key fields |
|---|---|
| MAINTENANCE_LOGS | maintenance_id (PK), vehicle_id (FK), note, cost, mileage, serviced_at |
| EXPENSES | expense_id (PK), owner_id (FK), label, amount (> 0), spent_at |
| REVIEWS | review_id (PK), booking_id (FK), from_user_id (FK), to_user_id (FK), rating 1–5, comment, created_at; UNIQUE (booking_id, from_user_id) |
| AUDIT_LOGS | audit_id (PK), user_id (FK, nullable), action, entity_type, entity_id, details, ip_address, created_at |

---

## 7. Normalization (why this design is clean)

- **1NF (no repeating groups):** each cell holds one value. For example, a vehicle does not store
  "OR.jpg, CR.jpg" in one field; each document is its own row in VEHICLE_DOCUMENTS.
- **2NF (no partial dependency):** every non-key field depends on the whole primary key.
  For example, vehicle name and plate are in VEHICLES, not copied into every booking.
- **3NF (no transitive dependency):** non-key fields depend only on the key.
  For example, the owner's name is not stored in BOOKINGS; we join through VEHICLES.owner_id → USERS.

Examples of fixes that make it 3NF:
1. In the prototype JSON, a booking stores `vehicleName` only when it is serialized for the screen
   (`bookingOut()` joins it). The saved booking stores only `vehicleId`. The SQL design does the same with a JOIN.
2. The renter's verification status is not copied in bookings; it lives once in RENTER_VERIFICATIONS.
3. Reviewer info for OR/CR is saved on the vehicle (`docsReviewedBy`), not repeated on each document row.

Denormalization we accept on purpose:
- `days`, `distance_km`, `rental`, `distance_fee`, `deposit`, `total` are saved in BOOKINGS even though
  they can be recomputed. Reason: prices and quotes at booking time must stay fixed even if the owner
  changes rates later. That is a valid business reason.

---

## 8. From `db.json` to SQL tables

| `db.json` | SQL table(s) |
|---|---|
| `users` (+ `licenseStatus`, `licenseAt`, `reviewedBy`, `reviewedAt`) | `users` + `renter_verifications` |
| `vehicles` (+ `docsStatus`, `docsAt`, `docsReviewedBy`, `docsReviewedAt`) | `vehicles` + `vehicle_documents` (status/reviewer stays on vehicles in this compact design) |
| `drivers` | `drivers` |
| `bookings` (+ `contract`, `payment`, `inspection`, `refund`) | `bookings` + `contracts` + `payments` + `inspections` |
| `locations` | `locations` |
| `alerts` | `alerts` |
| `maintenance` | `maintenance_logs` |
| `expenses` | `expenses` |
| `reviews` | `reviews` |
| `audit` | `audit_logs` |

Why JSON is okay for the prototype: zero setup, easy to demo on a school PC, easy to inspect.
Why MySQL for production: real relations, constraints, transactions, indexes, concurrent users, backups.

---

## 9. Constraints and indexes

- **UNIQUE:** `users.email`, `vehicles.plate`, `contracts.booking_id`, `inspections.booking_id`,
  `(vehicle_id, doc_type)` for documents, `(booking_id, from_user_id)` for reviews.
- **CHECK:** rating between 1 and 5, positive rates, positive expense, end date >= start date,
  reviewer is not the reviewed user.
- **FOREIGN KEY:** every relationship is enforced by the database, not only by code.
- **ON DELETE:** cascade only for child data that has no meaning alone (contract, inspection, locations);
  user references are restricted or set to NULL to keep history.
- **Indexes for common queries:**
  - `bookings(vehicle_id, start_date, end_date)` → double-booking check
  - `bookings(renter_id)` → "my bookings"
  - `locations(booking_id, recorded_at)` → trip trail
  - `alerts(owner_id, is_read)` → unread alerts
  - `audit(created_at)` → newest audit entries
- **Double-booking rule:** implemented in code and can also be checked with a query:
  ```sql
  SELECT COUNT(*) FROM bookings
  WHERE vehicle_id = ? AND status IN ('pending','approved','active')
    AND ? <= end_date AND start_date <= ?;
  ```
- **Money:** `DECIMAL(10,2)` so there are no floating-point rounding errors.

---

## 10. Sensitive data in the database

| Data | Where | Protection |
|---|---|---|
| Password | `password_hash` | scrypt hash with salt; never returned to the browser |
| ID photo, selfie | Encrypted `.enc` files; only file name in DB | AES-256-GCM; admin-only endpoint; view is logged |
| OR, CR | Encrypted `.enc` files; only file name in DB | AES-256-GCM; admin-only endpoint; view is logged |
| Driver license | Encrypted `.enc` file; only file name in DB | AES-256-GCM; viewed only by the owner of that driver or an admin; view is logged |
| Contract | `contracts` | Signed name + time + terms version + SHA-256 fingerprint |
| GPS trail | `locations` | Visible only to the renter of that booking and the vehicle owner; access checked in `bookingsFor()` |
| Consent | `users.consent_*` | Proves the user agreed to the privacy notice |

---

## 11. Common ERD questions and answers

**Q: Why is BOOKINGS in the middle?**
A: It is the transaction that connects a renter, a vehicle, a contract, a payment, an inspection, and GPS locations.

**Q: What is the cardinality between owner and vehicle?**
A: 1:N. One owner can have many vehicles; each vehicle has one owner (`vehicles.owner_id`).

**Q: What is the cardinality between booking and contract / inspection?**
A: 1:1. Each booking has one contract and at most one return inspection.

**Q: How do you stop one renter from booking the same car twice on the same date?**
A: In the API, we reject the request if another booking on that vehicle with status pending/approved/active
overlaps the dates. In SQL, an index on `(vehicle_id, start_date, end_date)` makes this check fast.

**Q: Why did you separate the verification table from users?**
A: Only renters are verified, and the reviewer/time/files are facts about the verification, not the account.
It keeps USERS simple and makes the sensitive documents easy to control.

**Q: Is the design normalized?**
A: Yes, up to 3NF. We only keep computed price fields in BOOKINGS on purpose, to save the price at booking time.

**Q: How are self-drive and with-driver requirements different in the ERD?**
A: Both bookings have a renter and a vehicle. A with-driver booking also has `driver_id`, which must point to a
DRIVERS row with status `verified` and the same owner as the vehicle. A self-drive booking leaves `driver_id` NULL.
