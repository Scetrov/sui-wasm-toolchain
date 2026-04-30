module hello_move_tests::greeter;

public fun greet(): vector<u8> {
    b"hello, tests"
}

public fun add(a: u64, b: u64): u64 {
    a + b
}
