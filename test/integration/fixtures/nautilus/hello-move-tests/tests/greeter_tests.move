#[test_only]
module hello_move_tests::greeter_tests;

use hello_move_tests::greeter;

#[test]
fun test_greet_passes() {
    let _ = greeter::greet();
    assert!(greeter::add(1, 2) == 3, 0);
}

#[test]
#[expected_failure(abort_code = 0)]
fun test_greet_fails() {
    // Deliberate failure: assert with the same abort code we expect; the
    // failing case for the unit-test runner is when add() returns the wrong
    // sum so the assert aborts with code 1 (NOT the expected_failure code).
    assert!(greeter::add(1, 2) == 4, 1);
}
