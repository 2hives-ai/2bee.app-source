//! RED regression tests — bug hunt 2026-12-01.
//!
//! 🔴 Each test here FAILS on the code it was written against, on purpose: it
//! pins a defect found in the bug hunt of 2026-12-01 and goes green only when
//! that defect is fixed.
//!
//! These drive the BUILT BINARY rather than calling `check_flags` & co. from the
//! in-file test module, because the contract they guard is the EXIT CODE a script
//! reads (`0` answered · `1` refused · `2` bad invocation) and the stdout it
//! would pipe to a machine — and both of those are decided in `main()`, which a
//! unit test cannot reach. Every test carries a control: the same command
//! without the defect, which must NOT exit 2, so a binary that refuses
//! everything cannot turn these green.

use std::process::{Command, Output};

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_2bee-slice"))
        .args(args)
        .output()
        .expect("the 2bee-slice binary runs")
}

fn code(o: &Output) -> i32 {
    o.status.code().unwrap_or(-1)
}

fn plate_dxf() -> String {
    concat!(env!("CARGO_MANIFEST_DIR"), "/../gates/fixtures/plate.dxf").to_string()
}

fn describe(o: &Output) -> String {
    let out = String::from_utf8_lossy(&o.stdout);
    format!(
        "exit {}, {} byte(s) on stdout (first line {:?}), stderr {:?}",
        code(o),
        o.stdout.len(),
        out.lines().next().unwrap_or(""),
        String::from_utf8_lossy(&o.stderr).lines().take(3).collect::<Vec<_>>()
    )
}

// Bug hunt 2026-12-01: a value flag at the END of argv with no value was read as absent — `--plant` with nothing after it ran the CLEAN program.
#[test]
fn a_value_flag_with_no_value_is_a_bad_invocation_never_a_clean_program() {
    // Control: the plant, spelled in full, refuses (exit 1, nothing on stdout).
    let planted = run(&["fixture", "rect-profile", "--plant", "deep"]);
    assert_eq!(code(&planted), 1, "control: --plant deep must refuse: {}", describe(&planted));

    let bare = run(&["fixture", "rect-profile", "--plant"]);
    assert!(
        code(&bare) == 2 && bare.stdout.is_empty(),
        "`fixture rect-profile --plant` (no value) must exit 2 with nothing on stdout — a negative \
         control whose name fell off the end ran the CLEAN program instead: {}",
        describe(&bare)
    );
}

// Bug hunt 2026-12-01: `recommend --depth` silently ignored an unreadable value and accepted nan / negative.
#[test]
fn an_unreadable_or_impossible_recommend_depth_is_refused_not_priced_as_a_through_cut() {
    let dxf = plate_dxf();
    let ok = run(&["recommend", &dxf, "--depth", "6"]);
    assert_ne!(code(&ok), 2, "control: --depth 6 must be accepted: {}", describe(&ok));

    let mut answered = Vec::new();
    for bad in ["6mm", "nan", "-6"] {
        let o = run(&["recommend", &dxf, "--depth", bad]);
        if code(&o) != 2 {
            answered.push(format!("--depth {bad}: {}", describe(&o)));
        }
    }
    assert!(
        answered.is_empty(),
        "each must be a bad invocation (exit 2) — they were answered as if the depth were declared \
         or absent: {answered:#?}"
    );
}

// Bug hunt 2026-12-01: extra positional arguments were silently dropped (`nest a.dxf b.dxf`, `fixture rect-profile deep`).
#[test]
fn a_positional_argument_nothing_reads_is_refused_not_dropped() {
    let dxf = plate_dxf();
    // A cutter, so that the one-drawing control actually PLANS (exit 0) — without
    // one both invocations stop at "no cutting tool was selected" (exit 1) and the
    // dropped drawing is never reached.
    let cfg = std::env::temp_dir().join(format!("bug-hunt-2026-12-01-nest-{}.json", std::process::id()));
    std::fs::write(&cfg, r#"{"tool_id":"End Mill - Down-cut 6mm 2F"}"#).unwrap();
    let cfg = cfg.to_string_lossy().to_string();

    let one = run(&["nest", &dxf, "--config", &cfg]);
    assert_eq!(code(&one), 0, "control: `nest <file> --config` plans: {}", describe(&one));
    let two = run(&["nest", &dxf, &dxf, "--config", &cfg]);

    let clean = run(&["fixture", "rect-profile"]);
    assert_eq!(code(&clean), 0, "control: `fixture rect-profile` emits: {}", describe(&clean));
    let extra = run(&["fixture", "rect-profile", "deep"]);
    let _ = std::fs::remove_file(&cfg);

    let mut dropped = Vec::new();
    if !(code(&two) == 2 && two.stdout.is_empty()) {
        dropped.push(format!(
            "`nest a.dxf b.dxf` — the second drawing was silently DROPPED: {} (one-drawing run \
             printed {} bytes, same program: {})",
            describe(&two),
            one.stdout.len(),
            one.stdout == two.stdout
        ));
    }
    if !(code(&extra) == 2 && extra.stdout.is_empty()) {
        dropped.push(format!(
            "`fixture rect-profile deep` — the operator meant `--plant deep` and got the clean \
             program: {} (same as the clean run: {})",
            describe(&extra),
            extra.stdout == clean.stdout
        ));
    }
    assert!(dropped.is_empty(), "must exit 2 with nothing on stdout: {dropped:#?}");
}

// Bug hunt 2026-12-01: `fit --tool-radius` and `--travel-margin` accepted negative values.
#[test]
fn a_negative_tool_radius_or_travel_margin_is_refused_by_fit() {
    let dxf = plate_dxf();
    let ok = run(&["fit", &dxf, "--tool-radius", "3", "--travel-margin", "2"]);
    assert_ne!(code(&ok), 2, "control: positive radius and margin are accepted: {}", describe(&ok));

    let mut accepted = Vec::new();
    for (flag, v) in [("--tool-radius", "-3"), ("--travel-margin", "-5")] {
        let o = run(&["fit", &dxf, flag, v]);
        if code(&o) != 2 {
            accepted.push(format!("{flag} {v}: {}", describe(&o)));
        }
    }
    assert!(
        accepted.is_empty(),
        "each must be a bad invocation — a negative radius/margin SHRINKS the extent fit checks \
         against travel, so it can report a part fits that runs off the axis: {accepted:#?}"
    );
}
