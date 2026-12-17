-- =====================================================================
-- RydeHaul relational database design (MySQL 8 / MariaDB 10.5 or newer)
-- ---------------------------------------------------------------------
-- The prototype keeps its data in data/db.json so it runs without
-- installing a database. This file is the "real" table design for the
-- production version and for the ERD in docs/02-DATABASE-ERD.md.
--
-- Design notes:
--   * IDs are short strings like 'u_ab12cd34ef' to match the prototype.
--   * Money uses DECIMAL so pesos do not get rounding errors.
--   * Passwords are stored only as a scrypt hash, never plain text.
--   * Photos (ID, selfie, OR, CR) stay encrypted on disk. The database
--     stores only the file name, MIME type, and who uploaded it.
--   * Sensitive actions (viewing an ID, verifying, booking) go to audit_logs.
-- =====================================================================

CREATE DATABASE IF NOT EXISTS rydehaul
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE rydehaul;

-- ---------------------------------------------------------------------
-- 1. USERS: one row for each renter, owner, or admin.
-- ---------------------------------------------------------------------
CREATE TABLE users (
  user_id          VARCHAR(32)  PRIMARY KEY,
  name             VARCHAR(100) NOT NULL,
  email            VARCHAR(150) NOT NULL UNIQUE,
  phone            VARCHAR(20),
  password_hash    VARCHAR(255) NOT NULL,           -- scrypt "salt:hash"
  role             ENUM('renter','owner','admin') NOT NULL,
  consent_version  VARCHAR(10),                     -- Data Privacy Act consent
  consent_at       DATETIME,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 2. RENTER_VERIFICATIONS: ID + selfie check of a renter (one per renter).
--    Separated from USERS so only renters have verification rows and so
--    reviewers can see who checked the ID and when.
-- ---------------------------------------------------------------------
CREATE TABLE renter_verifications (
  user_id        VARCHAR(32) PRIMARY KEY,
  status         ENUM('none','pending','verified','rejected') NOT NULL DEFAULT 'none',
  id_file        VARCHAR(255),                      -- encrypted file name
  id_mime        VARCHAR(30),
  selfie_file    VARCHAR(255),
  selfie_mime    VARCHAR(30),
  submitted_at   DATETIME,
  reviewed_by    VARCHAR(32),                       -- admin who checked it
  reviewed_at    DATETIME,
  remarks        VARCHAR(255),
  CONSTRAINT fk_verif_user   FOREIGN KEY (user_id)     REFERENCES users(user_id) ON DELETE CASCADE,
  CONSTRAINT fk_verif_admin  FOREIGN KEY (reviewed_by) REFERENCES users(user_id) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 2b. DRIVERS: driver profiles of an owner, used for with-driver bookings.
--     The license photo is encrypted on disk; status is verified by the
--     owner or by an admin before the driver can be assigned to a booking.
-- ---------------------------------------------------------------------
CREATE TABLE drivers (
  driver_id        VARCHAR(32) PRIMARY KEY,
  owner_id         VARCHAR(32) NOT NULL,
  name             VARCHAR(100) NOT NULL,
  phone            VARCHAR(20),
  license_no       VARCHAR(40) NOT NULL,
  license_file     VARCHAR(255),
  license_mime     VARCHAR(30),
  status           ENUM('pending','verified','rejected') NOT NULL DEFAULT 'pending',
  reviewed_by      VARCHAR(32),
  reviewed_by_role ENUM('owner','admin'),
  reviewed_at      DATETIME,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_driver_owner    FOREIGN KEY (owner_id)    REFERENCES users(user_id),
  CONSTRAINT fk_driver_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(user_id) ON DELETE SET NULL
) ENGINE=InnoDB;
CREATE INDEX idx_driver_owner  ON drivers(owner_id);
CREATE INDEX idx_driver_status ON drivers(status);

-- ---------------------------------------------------------------------
-- 3. VEHICLES: fleet of each owner.
-- ---------------------------------------------------------------------
CREATE TABLE vehicles (
  vehicle_id       VARCHAR(32)  PRIMARY KEY,
  owner_id         VARCHAR(32)  NOT NULL,
  name             VARCHAR(100) NOT NULL,
  type             VARCHAR(30)  NOT NULL DEFAULT 'Van',
  plate            VARCHAR(20)  NOT NULL UNIQUE,     -- plate number is unique
  seats            INT          NOT NULL DEFAULT 4,
  rate_per_day     DECIMAL(10,2) NOT NULL,
  rate_per_km      DECIMAL(10,2) NOT NULL,
  status           ENUM('available','rented','maintenance') NOT NULL DEFAULT 'available',
  docs_status      ENUM('none','pending','verified','rejected') NOT NULL DEFAULT 'none',
  mileage          INT          NOT NULL DEFAULT 0,
  last_service_km  INT          NOT NULL DEFAULT 0,
  service_every_km INT          NOT NULL DEFAULT 5000,
  geofence_km      DECIMAL(5,1) NOT NULL DEFAULT 15.0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_vehicle_owner FOREIGN KEY (owner_id) REFERENCES users(user_id),
  CONSTRAINT chk_vehicle_rates CHECK (rate_per_day > 0 AND rate_per_km > 0)
) ENGINE=InnoDB;
CREATE INDEX idx_vehicle_owner ON vehicles(owner_id);

-- ---------------------------------------------------------------------
-- 4. VEHICLE_DOCUMENTS: OR and CR photos of a vehicle.
--    One row for the OR, one row for the CR.
-- ---------------------------------------------------------------------
CREATE TABLE vehicle_documents (
  doc_id      VARCHAR(32) PRIMARY KEY,
  vehicle_id  VARCHAR(32) NOT NULL,
  doc_type    ENUM('OR','CR') NOT NULL,
  file_name   VARCHAR(255) NOT NULL,                -- encrypted file on disk
  mime        VARCHAR(30),
  uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_vdoc_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(vehicle_id) ON DELETE CASCADE,
  CONSTRAINT uq_vdoc UNIQUE (vehicle_id, doc_type)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 5. BOOKINGS: the rental transaction.
-- ---------------------------------------------------------------------
CREATE TABLE bookings (
  booking_id     VARCHAR(32) PRIMARY KEY,
  renter_id      VARCHAR(32) NOT NULL,
  vehicle_id     VARCHAR(32) NOT NULL,
  service        VARCHAR(30)  NOT NULL DEFAULT 'Travel',
  drive_option   ENUM('self-drive','with-driver') NOT NULL DEFAULT 'self-drive',
  driver_id      VARCHAR(32),                       -- required for with-driver
  start_date     DATE NOT NULL,
  end_date       DATE NOT NULL,
  pickup_label   VARCHAR(60) NOT NULL,
  pickup_lat     DECIMAL(9,6) NOT NULL,
  pickup_lng     DECIMAL(9,6) NOT NULL,
  dropoff_label  VARCHAR(60) NOT NULL,
  dropoff_lat    DECIMAL(9,6) NOT NULL,
  dropoff_lng    DECIMAL(9,6) NOT NULL,
  days           SMALLINT NOT NULL,
  distance_km    DECIMAL(8,1) NOT NULL,
  rental         DECIMAL(10,2) NOT NULL,
  distance_fee   DECIMAL(10,2) NOT NULL,
  deposit        DECIMAL(10,2) NOT NULL,
  total          DECIMAL(10,2) NOT NULL,
  status         ENUM('pending','approved','rejected','active','completed','cancelled') NOT NULL DEFAULT 'pending',
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at     DATETIME,
  completed_at   DATETIME,
  CONSTRAINT fk_booking_renter  FOREIGN KEY (renter_id)  REFERENCES users(user_id),
  CONSTRAINT fk_booking_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(vehicle_id),
  CONSTRAINT fk_booking_driver  FOREIGN KEY (driver_id)  REFERENCES drivers(driver_id) ON DELETE SET NULL,
  CONSTRAINT chk_booking_dates  CHECK (end_date >= start_date)
) ENGINE=InnoDB;
CREATE INDEX idx_booking_vehicle_dates ON bookings(vehicle_id, start_date, end_date);
CREATE INDEX idx_booking_renter ON bookings(renter_id);
CREATE INDEX idx_booking_status ON bookings(status);

-- ---------------------------------------------------------------------
-- 6. CONTRACTS: signed rental agreement (one per booking).
--    contract_hash proves the contract was not edited after signing.
-- ---------------------------------------------------------------------
CREATE TABLE contracts (
  contract_id    VARCHAR(32) PRIMARY KEY,
  booking_id     VARCHAR(32) NOT NULL UNIQUE,
  terms_version  VARCHAR(10) NOT NULL,
  signed_name    VARCHAR(100) NOT NULL,
  signed_at      DATETIME NOT NULL,
  contract_hash  CHAR(64) NOT NULL,                 -- SHA-256 fingerprint
  CONSTRAINT fk_contract_booking FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 7. PAYMENTS: payment record of a booking (simulated in the prototype).
-- ---------------------------------------------------------------------
CREATE TABLE payments (
  payment_id   VARCHAR(32) PRIMARY KEY,
  booking_id   VARCHAR(32) NOT NULL,
  method       ENUM('gcash','maya','card','cash') NOT NULL,
  amount       DECIMAL(10,2) NOT NULL,
  status       VARCHAR(30) NOT NULL,                -- paid / pay on pickup
  reference_no VARCHAR(40),
  paid_at      DATETIME,
  CONSTRAINT fk_payment_booking FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 8. INSPECTIONS: return check (one per completed booking).
-- ---------------------------------------------------------------------
CREATE TABLE inspections (
  inspection_id  VARCHAR(32) PRIMARY KEY,
  booking_id     VARCHAR(32) NOT NULL UNIQUE,
  mileage        INT NOT NULL,
  fuel           VARCHAR(10) NOT NULL DEFAULT 'Full',
  damage         ENUM('none','minor','major') NOT NULL DEFAULT 'none',
  damage_charge  DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  refund         DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  notes          TEXT,
  inspected_by   VARCHAR(32) NOT NULL,
  inspected_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_insp_booking FOREIGN KEY (booking_id)   REFERENCES bookings(booking_id) ON DELETE CASCADE,
  CONSTRAINT fk_insp_owner   FOREIGN KEY (inspected_by) REFERENCES users(user_id),
  CONSTRAINT chk_insp_charge CHECK (damage_charge >= 0 AND refund >= 0)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 9. LOCATIONS: GPS points sent during an active rental.
--    This table gets many rows, so it has its own numeric key and an index.
-- ---------------------------------------------------------------------
CREATE TABLE locations (
  location_id  BIGINT AUTO_INCREMENT PRIMARY KEY,
  booking_id   VARCHAR(32) NOT NULL,
  lat          DECIMAL(9,6) NOT NULL,
  lng          DECIMAL(9,6) NOT NULL,
  recorded_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_loc_booking FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE CASCADE
) ENGINE=InnoDB;
CREATE INDEX idx_location_booking_time ON locations(booking_id, recorded_at);

-- ---------------------------------------------------------------------
-- 10. ALERTS: geofence (off-route) and maintenance reminders for owners.
-- ---------------------------------------------------------------------
CREATE TABLE alerts (
  alert_id    VARCHAR(32) PRIMARY KEY,
  booking_id  VARCHAR(32),
  vehicle_id  VARCHAR(32) NOT NULL,
  owner_id    VARCHAR(32) NOT NULL,
  type        ENUM('geofence','service') NOT NULL,
  message     VARCHAR(255) NOT NULL,
  is_read     TINYINT(1) NOT NULL DEFAULT 0,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_alert_booking FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE SET NULL,
  CONSTRAINT fk_alert_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(vehicle_id),
  CONSTRAINT fk_alert_owner   FOREIGN KEY (owner_id)   REFERENCES users(user_id)
) ENGINE=InnoDB;
CREATE INDEX idx_alert_owner_read ON alerts(owner_id, is_read);

-- ---------------------------------------------------------------------
-- 11. MAINTENANCE_LOGS: service history of a vehicle.
-- ---------------------------------------------------------------------
CREATE TABLE maintenance_logs (
  maintenance_id VARCHAR(32) PRIMARY KEY,
  vehicle_id     VARCHAR(32) NOT NULL,
  note           VARCHAR(255) NOT NULL,
  cost           DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  mileage        INT NOT NULL,
  serviced_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_maint_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(vehicle_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 12. EXPENSES: other costs paid by an owner (fuel, registration, etc.).
-- ---------------------------------------------------------------------
CREATE TABLE expenses (
  expense_id  VARCHAR(32) PRIMARY KEY,
  owner_id    VARCHAR(32) NOT NULL,
  label       VARCHAR(100) NOT NULL,
  amount      DECIMAL(10,2) NOT NULL,
  spent_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_expense_owner FOREIGN KEY (owner_id) REFERENCES users(user_id),
  CONSTRAINT chk_expense_amount CHECK (amount > 0)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 13. REVIEWS: mutual rating after a completed rental.
--     One review from each side (renter -> owner, owner -> renter).
-- ---------------------------------------------------------------------
CREATE TABLE reviews (
  review_id     VARCHAR(32) PRIMARY KEY,
  booking_id    VARCHAR(32) NOT NULL,
  from_user_id  VARCHAR(32) NOT NULL,
  to_user_id    VARCHAR(32) NOT NULL,
  rating        TINYINT NOT NULL,
  comment       VARCHAR(300),
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_review_booking FOREIGN KEY (booking_id)   REFERENCES bookings(booking_id) ON DELETE CASCADE,
  CONSTRAINT fk_review_from    FOREIGN KEY (from_user_id) REFERENCES users(user_id),
  CONSTRAINT fk_review_to      FOREIGN KEY (to_user_id)   REFERENCES users(user_id),
  CONSTRAINT uq_review_once    UNIQUE (booking_id, from_user_id),
  CONSTRAINT chk_review_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT chk_review_people CHECK (from_user_id <> to_user_id)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- 14. AUDIT_LOGS: who did what and when (security + accountability).
--     Example actions: login.success, license.view, license.verified,
--     vehicle.docs.view, booking.create, booking.approve, booking.return.
-- ---------------------------------------------------------------------
CREATE TABLE audit_logs (
  audit_id    BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id     VARCHAR(32),                          -- NULL for failed login
  action      VARCHAR(60) NOT NULL,
  entity_type VARCHAR(30),
  entity_id   VARCHAR(32),
  details     VARCHAR(200),
  ip_address  VARCHAR(45),
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_audit_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL
) ENGINE=InnoDB;
CREATE INDEX idx_audit_time ON audit_logs(created_at);

-- ---------------------------------------------------------------------
-- Helpful reporting views (optional)
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW owner_earnings AS
SELECT v.owner_id,
       COUNT(b.booking_id)                    AS completed_trips,
       SUM(b.rental + b.distance_fee + COALESCE(i.damage_charge, 0)) AS gross_revenue
FROM bookings b
JOIN vehicles v ON v.vehicle_id = b.vehicle_id
LEFT JOIN inspections i ON i.booking_id = b.booking_id
WHERE b.status = 'completed'
GROUP BY v.owner_id;

CREATE OR REPLACE VIEW pending_verifications AS
SELECT u.user_id, u.name, u.email, rv.submitted_at
FROM renter_verifications rv
JOIN users u ON u.user_id = rv.user_id
WHERE rv.status = 'pending';
