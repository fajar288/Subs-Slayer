use jiff::civil::date;
use subsslayer_desktop_lib::bridge::{
    TrackTrialRequest, is_allowed_extension_origin, validate_track_trial_request,
};
use subsslayer_desktop_lib::commands::{
    read_validated_file, validate_directory_path, write_validated_file,
};
use tempfile::tempdir;

#[test]
fn read_validated_file_enforces_extension_size_and_traversal() {
    let dir = tempdir().unwrap();
    let csv_path = dir.path().join("statement.csv");
    std::fs::write(&csv_path, b"date,desc,amount\n2026-12-01,Netflix,-15.49\n").unwrap();

    let bytes = read_validated_file(csv_path.to_str().unwrap(), &["csv"], 1024).unwrap();
    assert!(bytes.starts_with(b"date,desc,amount"));

    let txt_path = dir.path().join("secret.txt");
    std::fs::write(&txt_path, b"not allowed").unwrap();
    let err_ext = read_validated_file(txt_path.to_str().unwrap(), &["csv"], 1024).unwrap_err();
    assert!(err_ext.to_string().contains("unsupported file extension"));

    let err_size = read_validated_file(csv_path.to_str().unwrap(), &["csv"], 10).unwrap_err();
    assert!(err_size.to_string().contains("exceeds maximum allowed limit"));

    let traversal_path = format!("{}/../statement.csv", dir.path().display());
    let err_trav = read_validated_file(&traversal_path, &["csv"], 1024).unwrap_err();
    assert!(err_trav.to_string().contains("parent directory traversal"));
}

#[test]
fn write_validated_file_enforces_extension_parent_and_size() {
    let dir = tempdir().unwrap();
    let out_ics = dir.path().join("renewals.ics");
    let written = write_validated_file(
        out_ics.to_str().unwrap(),
        &["ics"],
        b"BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n",
        4096,
    )
    .unwrap();
    assert!(written.exists());

    let bad_exe = dir.path().join("payload.exe");
    let err_ext =
        write_validated_file(bad_exe.to_str().unwrap(), &["png"], b"MZ", 4096).unwrap_err();
    assert!(err_ext.to_string().contains("unsupported file extension"));

    let traversal = format!("{}/../escape.ics", dir.path().display());
    let err_trav = write_validated_file(&traversal, &["ics"], b"x", 4096).unwrap_err();
    assert!(err_trav.to_string().contains("parent directory traversal"));

    let err_dir = validate_directory_path(out_ics.to_str().unwrap()).unwrap_err();
    assert!(err_dir.to_string().contains("existing directory"));
}

#[test]
fn bridge_origin_allowlist_permits_extension_schemes_only() {
    assert!(is_allowed_extension_origin(Some(
        "chrome-extension://abcdefghijklmnop"
    )));
    assert!(is_allowed_extension_origin(Some(
        "moz-extension://12345678-1234-1234-1234-1234567890ab"
    )));
    assert!(!is_allowed_extension_origin(None));
    assert!(!is_allowed_extension_origin(Some("null")));
    assert!(!is_allowed_extension_origin(Some("https://evil.example")));
    assert!(!is_allowed_extension_origin(Some("http://localhost:3000")));
    assert!(!is_allowed_extension_origin(Some(
        "chrome-extension://abc/extra"
    )));
}

#[test]
fn bridge_track_trial_request_validates_urls_and_lengths() {
    let valid = TrackTrialRequest {
        vendor_id: Some("adobe-creative-cloud".to_owned()),
        display_name: "  Adobe CC  ".to_owned(),
        category: Some("productivity".to_owned()),
        amount_minor: Some(5999),
        currency: Some("USD".to_owned()),
        billing_cycle: None,
        trial_ends_at: date(2026, 12, 20),
        next_billing_date: None,
        checkout_url: Some("https://account.adobe.com/plans".to_owned()),
        notes: Some("Cancel before end".to_owned()),
    };
    let ok = validate_track_trial_request(valid.clone()).unwrap();
    assert_eq!(ok.display_name, "Adobe CC");

    let mut bad_url = valid.clone();
    bad_url.checkout_url = Some("javascript:alert(1)".to_owned());
    assert!(validate_track_trial_request(bad_url).is_err());

    let mut long_name = valid;
    long_name.display_name = "x".repeat(200);
    assert!(validate_track_trial_request(long_name).is_err());
}
