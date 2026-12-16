# Route-slot loop encoding

The logical route-slot index records the ordered anchors assigned to Bus A and
Bus B. Suppose Bus A has `a` anchors and Bus B has `b` anchors:

1. 0 <= a + b <= 5, 0 <= a <= 5, 0 <= b <= 3 (Boundary Conditions)
2. Choose Bus B's loops from L1-L3, then remove those choices from Bus A
3. Permute each selected bus independently

For fixed `a,b`, the count is `C(3,b) * C(5-b,a) * a! * b!`. Summing every
valid pair gives 647 arrangements.

This gives all codes in `state_codes/state_code_list.txt`, which are always
eight digits and contain at least three zeroes.

- The first five digits are the Bus A slots, padded on the right with `0`.
- The last three digits are the Bus B slots, with the same padding.
- Digits `1` and `2` are the paired L1/VL1 and L2/VL2 anchors. Moving either
  digit reorders both members of that pair. The anchor remains in its assigned
  slot while either or both members are bypassed; removing the hardware loop
  from the bus removes the anchor.
- Digits `3` through `5` remain ordinary physical-loop entries and are omitted
  while their loop is bypassed.

Within an assigned pair, `route_iov` selects whether the virtual member is
bypassed and `route_misc` selects whether the physical member is bypassed.
That represents physical only, virtual only, physical into virtual, or neither
without losing the pair's ordered bus position.

The logical 10-bit index uses byte 2 for bits 7..0 and byte-3 bits 3..2 for
bits 9..8. Existing indices 1..235 retain their meanings; logical index 0 is
the no-change sentinel.
