# Min Stack

Maintain a stack of 64-bit integers supporting `PUSH x`, `POP`, and `MIN` in $O(1)$ worst-case time per operation.

## Input
- Line 1: `q` (1 ≤ q ≤ 200000), the number of operations.
- Next `q` lines, each one of:
  - `PUSH x` (|x| ≤ 10^12): push integer `x` onto the top of the stack.
  - `POP`: remove the top element if the stack is non-empty; do nothing if empty.
  - `MIN`: print the minimum element currently on the stack, or `EMPTY` if the stack is empty.

## Output
One line per `MIN` operation: the minimum 64-bit integer or `EMPTY`.

## Example
Input
```
8
MIN
PUSH 5
MIN
PUSH 3
MIN
POP
MIN
POP
```
Output
```
EMPTY
5
3
5
```

## Limits
Time limit: 1 second. Memory limit: 256 MB. Compiled with `g++ -std=c++17 -O2`.

## Constraints
The lab constraints and their deductions are in `constraints.json`. A submission is Accepted when it passes every test; the constraints are checked separately, before grades are published.
