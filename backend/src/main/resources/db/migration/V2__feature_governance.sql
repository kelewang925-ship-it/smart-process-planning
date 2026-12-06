CREATE TABLE feature_governance_catalog_lock (
    id TINYINT PRIMARY KEY
);
INSERT INTO feature_governance_catalog_lock (id) VALUES (1);

CREATE TABLE feature_governance_definition (
    code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    active_version INT NULL,
    next_version INT NOT NULL DEFAULT 1,
    enabled BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE feature_governance_draft (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    owner_id VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    base_version INT NULL,
    revision INT NOT NULL,
    status VARCHAR(20) NOT NULL,
    definition JSON NOT NULL,
    content_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    FOREIGN KEY (code) REFERENCES feature_governance_definition(code),
    INDEX feature_draft_owner (owner_id, updated_at)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE feature_governance_review (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    draft_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    revision INT NOT NULL,
    content_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    submitter_id VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    reviewer_id VARCHAR(160) COLLATE utf8mb4_bin NULL,
    status VARCHAR(20) NOT NULL,
    note VARCHAR(1000) NULL,
    submitted_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    decided_at TIMESTAMP(6) NULL,
    FOREIGN KEY (draft_id) REFERENCES feature_governance_draft(id),
    UNIQUE KEY feature_review_revision (draft_id, revision)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE feature_governance_version (
    code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version INT NOT NULL,
    definition JSON NOT NULL,
    content_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    review_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    published_by VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    published_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (code, version),
    FOREIGN KEY (code) REFERENCES feature_governance_definition(code),
    FOREIGN KEY (review_id) REFERENCES feature_governance_review(id)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE feature_governance_sample (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    owner_id VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    job_id VARCHAR(160) NOT NULL,
    asset JSON NOT NULL,
    polarity VARCHAR(12) NOT NULL,
    expected JSON NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (code) REFERENCES feature_governance_definition(code),
    INDEX feature_sample_code (code, created_at)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE feature_governance_test (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    draft_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    revision INT NOT NULL,
    content_hash CHAR(64) CHARACTER SET ascii NOT NULL,
    owner_id VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    status VARCHAR(20) NOT NULL,
    report JSON NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (draft_id) REFERENCES feature_governance_draft(id),
    INDEX feature_test_revision (draft_id, revision, status)
) DEFAULT CHARACTER SET utf8mb4;

CREATE TABLE feature_governance_audit (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    code VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    version INT NULL,
    actor_id VARCHAR(160) COLLATE utf8mb4_bin NOT NULL,
    action VARCHAR(20) NOT NULL,
    note VARCHAR(1000) NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (code) REFERENCES feature_governance_definition(code)
) DEFAULT CHARACTER SET utf8mb4;
