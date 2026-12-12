# Bench summary (results.csv)

| Configuration | quality | -ac | live | load ms | 5 s median (max EN/NL) | 30 s median | 70 s after release | WER EN | WER NL | WER |
|---|---|---|---|---|---|---|---|---|---|---|
| whisper-server/cpu/large-v3-turbo-q5_0/t6 | fast | 0 | off | 941 | 80182 | – | – | 0.0 | 0.0 | 0.0 |
| whisper-server/cpu/large-v3-turbo-q5_0/t6 | fast | 0 | on | 941 | 79258 | – | – | 0.0 | 0.0 | 0.0 |
| whisper-server/cpu/large-v3-turbo-q5_0/t8 | fast | 0 | off | 1124 | 71973 | – | – | 0.0 | 0.0 | 0.0 |
| whisper-server/cpu/large-v3-turbo-q5_0/t8 | fast | 0 | on | 1124 | 70989 | – | – | 0.0 | 0.0 | 0.0 |
| whisper-cli/cpu/large-v3-turbo-q5_0/t4 | fast | 0 | off | – | 39963 | – | – | 0.0 | 0.0 | 0.0 |
| whisper-server/blas/large-v3-turbo-q5_0/t4 | fast | 0 | off | 2141 | 41903 | 125869 | 216450 | 1.2 | 1.8 | 1.5 |
| whisper-server/blas/large-v3-turbo-q5_0/t4 | fast | 0 | on | 2141 | 40919 | 116581 | 179214 | 1.2 | 1.8 | 1.5 |
| whisper-server/blas/large-v3-turbo-q5_0/t4 | accurate | 0 | off | 1161 | 42563 | 126948 | 211469 | 1.2 | 1.8 | 1.5 |
| whisper-server/blas/large-v3-turbo-q5_0/t4 | accurate | 0 | on | 1161 | 41579 | 117660 | 174233 | 1.2 | 1.8 | 1.5 |
| whisper-server/blas/large-v3-turbo-q8_0/t4 | fast | 0 | off | 3336 | 41235 | 124020 | 207367 | 1.2 | 1.8 | 1.5 |
| whisper-server/blas/large-v3-turbo-q8_0/t4 | fast | 0 | on | 3336 | 40281 | 114732 | 170131 | 1.2 | 1.8 | 1.5 |
| whisper-server/blas/large-v3-turbo-q8_0/t4 | accurate | 0 | off | 3336 | 41481 | 125507 | 209718 | 1.2 | 1.8 | 1.5 |
| whisper-server/blas/large-v3-turbo-q8_0/t4 | accurate | 0 | on | 3336 | 40557 | 116219 | 172482 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q5_0/t4 | fast | 0 | off | 937 | 78660 | 219558 | 366122 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q5_0/t4 | fast | 0 | on | 937 | 77736 | 210270 | 328886 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q5_0/t4 | accurate | 0 | off | 937 | 74260 | 221354 | 368355 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q5_0/t4 | accurate | 0 | on | 937 | 73336 | 212066 | 331119 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q8_0/t4 | fast | 0 | off | 1724 | 59414 | 199756 | 270292 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q8_0/t4 | fast | 0 | on | 1724 | 58430 | 190468 | 233056 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q8_0/t4 | accurate | 0 | off | 1724 | 54237 | 165276 | 287389 | 1.2 | 1.8 | 1.5 |
| whisper-server/cpu/large-v3-turbo-q8_0/t4 | accurate | 0 | on | 1724 | 53313 | 155988 | 250153 | 1.2 | 1.8 | 1.5 |
| parakeet/int8/t4 | fast | 0 | off | 4633 | 822 | 2416 | 5571 | 1.4 | 4.8 | 3.1 |
| parakeet/int8/t4 | fast | 0 | on | 4633 | 0 | 1609 | 531 | 1.4 | 4.8 | 3.1 |
| parakeet/int8/t6 | fast | 0 | off | 2537 | 734 | – | – | 0.0 | 7.7 | 3.9 |
| parakeet/int8/t6 | fast | 0 | on | 2537 | 0 | – | – | 0.0 | 7.7 | 3.9 |
| parakeet/int8/t8 | fast | 0 | off | 2712 | 899 | – | – | 0.0 | 7.7 | 3.9 |
| parakeet/int8/t8 | fast | 0 | on | 2712 | 0 | – | – | 0.0 | 7.7 | 3.9 |
| whisper-server/cpu/small-q8_0/t4 | accurate | 0 | off | 1114 | 10672 | 32443 | 54576 | 1.4 | 9.5 | 5.5 |
| whisper-server/cpu/small-q8_0/t4 | accurate | 0 | on | 1114 | 9688 | 23155 | 17340 | 1.4 | 9.5 | 5.5 |
| whisper-server/blas/small-q8_0/t4 | accurate | 0 | off | 553 | 8400 | 34988 | 54510 | 1.4 | 9.5 | 5.5 |
| whisper-server/blas/small-q8_0/t4 | accurate | 0 | on | 553 | 7416 | 25700 | 17274 | 1.4 | 9.5 | 5.5 |
| whisper-server/cpu/small-q5_1/t4 | accurate | 0 | off | 893 | 15323 | 46802 | 79603 | 1.9 | 9.5 | 5.7 |
| whisper-server/cpu/small-q5_1/t4 | accurate | 0 | on | 893 | 14399 | 37514 | 42367 | 1.9 | 9.5 | 5.7 |
| whisper-server/blas/small-q5_1/t4 | accurate | 0 | off | 557 | 8662 | 27017 | 46418 | 1.9 | 9.5 | 5.7 |
| whisper-server/blas/small-q5_1/t4 | accurate | 0 | on | 557 | 7678 | 17729 | 9723 | 1.9 | 9.5 | 5.7 |
| whisper-server/cpu/small-q5_1/t4 | fast | 0 | off | 893 | 15813 | 45622 | 77381 | 1.2 | 10.4 | 5.8 |
| whisper-server/cpu/small-q5_1/t4 | fast | 0 | on | 893 | 14889 | 36334 | 40145 | 1.2 | 10.4 | 5.8 |
| whisper-server/blas/small-q5_1/t4 | fast | 0 | off | 557 | 8163 | 24300 | 42045 | 1.2 | 10.4 | 5.8 |
| whisper-server/blas/small-q5_1/t4 | fast | 0 | on | 557 | 7179 | 15012 | 8442 | 1.2 | 10.4 | 5.8 |
| whisper-server/cpu/base-q8_0/t4 | accurate | 0 | off | 558 | 3327 | 9477 | 16151 | 2.1 | 10.2 | 6.1 |
| whisper-server/cpu/base-q8_0/t4 | accurate | 0 | on | 558 | 2343 | 4062 | 2890 | 2.1 | 10.2 | 6.1 |
| whisper-server/cpu/small-q8_0/t4 | fast | 0 | off | 1114 | 10774 | 31249 | 51154 | 1.2 | 11.3 | 6.3 |
| whisper-server/cpu/small-q8_0/t4 | fast | 0 | on | 1114 | 9850 | 21961 | 13918 | 1.2 | 11.3 | 6.3 |
| whisper-server/blas/small-q8_0/t4 | fast | 0 | off | 553 | 8021 | 24265 | 40723 | 1.2 | 11.3 | 6.3 |
| whisper-server/blas/small-q8_0/t4 | fast | 0 | on | 553 | 7097 | 14977 | 8220 | 1.2 | 11.3 | 6.3 |
| whisper-server/blas/base-q5_1/t4 | accurate | 0 | off | 819 | 2673 | 8301 | 14038 | 1.2 | 12.1 | 6.6 |
| whisper-server/blas/base-q5_1/t4 | accurate | 0 | on | 819 | 1689 | 3763 | 2354 | 1.2 | 12.1 | 6.6 |
| whisper-server/blas/base-q8_0/t4 | accurate | 0 | off | 325 | 2559 | 7744 | 14066 | 2.3 | 11.1 | 6.7 |
| whisper-server/blas/base-q8_0/t4 | accurate | 0 | on | 325 | 1575 | 3485 | 2600 | 2.3 | 11.1 | 6.7 |
| whisper-server/cpu/base-q5_1/t6 | fast | 0 | off | 338 | 4473 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/base-q5_1/t6 | fast | 0 | on | 338 | 3489 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q5_1/t6 | fast | 0 | off | 543 | 15566 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q5_1/t6 | fast | 0 | on | 543 | 14642 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/base-q5_1/t8 | fast | 0 | off | 335 | 4052 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/base-q5_1/t8 | fast | 0 | on | 335 | 3128 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q5_1/t8 | fast | 0 | off | 544 | 19364 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q5_1/t8 | fast | 0 | on | 544 | 18380 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-cli/cpu/base-q5_1/t4 | fast | 0 | off | – | 3095 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-cli/cpu/small-q5_1/t4 | fast | 0 | off | – | 12764 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q5_1/t4 | fast | auto | off | 893 | 2627 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q5_1/t4 | fast | auto | on | 893 | 1698 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q8_0/t4 | fast | auto | off | 1114 | 1759 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/small-q8_0/t4 | fast | auto | on | 1114 | 816 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/blas/small-q5_1/t4 | fast | auto | off | 557 | 1707 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/blas/small-q5_1/t4 | fast | auto | on | 557 | 783 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/blas/small-q8_0/t4 | fast | auto | off | 553 | 1626 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/blas/small-q8_0/t4 | fast | auto | on | 553 | 702 | – | – | 0.0 | 15.4 | 7.7 |
| whisper-server/cpu/base-q5_1/t4 | fast | 0 | off | 269 | 3403 | 12367 | 20223 | 1.4 | 16.8 | 9.1 |
| whisper-server/cpu/base-q5_1/t4 | fast | 0 | on | 269 | 2479 | 4231 | 3826 | 1.4 | 16.8 | 9.1 |
| whisper-server/cpu/base-q5_1/t4 | accurate | 0 | off | 269 | 4370 | 12868 | 23447 | 1.2 | 17.7 | 9.4 |
| whisper-server/cpu/base-q5_1/t4 | accurate | 0 | on | 269 | 3446 | 5497 | 4385 | 1.2 | 17.7 | 9.4 |
| whisper-server/cpu/base-q8_0/t4 | fast | 0 | off | 558 | 3017 | 8818 | 14898 | 1.0 | 18.6 | 9.8 |
| whisper-server/cpu/base-q8_0/t4 | fast | 0 | on | 558 | 2033 | 2885 | 2743 | 1.0 | 18.6 | 9.8 |
| whisper-server/blas/base-q5_1/t4 | fast | 0 | off | 819 | 2368 | 7194 | 12312 | 1.2 | 22.7 | 11.9 |
| whisper-server/blas/base-q5_1/t4 | fast | 0 | on | 819 | 1384 | 2538 | 2241 | 1.2 | 22.7 | 11.9 |
| whisper-server/blas/base-q8_0/t4 | fast | 0 | off | 325 | 2285 | 7092 | 11938 | 2.2 | 26.3 | 14.2 |
| whisper-server/blas/base-q8_0/t4 | fast | 0 | on | 325 | 1353 | 2440 | 2271 | 2.2 | 26.3 | 14.2 |
| whisper-server/cpu/base-q5_1/t4 | fast | auto | off | 269 | 984 | – | – | 0.0 | 30.8 | 15.4 |
| whisper-server/cpu/base-q5_1/t4 | fast | auto | on | 269 | 0 | – | – | 0.0 | 30.8 | 15.4 |
| whisper-server/blas/large-v3-turbo-q5_0/t4 | fast | auto | off | 1070 | 9124 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/blas/large-v3-turbo-q5_0/t4 | fast | auto | on | 1070 | 8200 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/blas/large-v3-turbo-q8_0/t4 | fast | auto | off | 3336 | 8196 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/blas/large-v3-turbo-q8_0/t4 | fast | auto | on | 3336 | 7272 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/cpu/large-v3-turbo-q5_0/t4 | fast | auto | off | 937 | 11886 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/cpu/large-v3-turbo-q5_0/t4 | fast | auto | on | 937 | 10962 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/cpu/large-v3-turbo-q8_0/t4 | fast | auto | off | 1724 | 8421 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/cpu/large-v3-turbo-q8_0/t4 | fast | auto | on | 1724 | 7497 | – | – | 20.0 | 15.4 | 17.7 |
| whisper-server/cpu/base-q8_0/t4 | fast | auto | off | 558 | 583 | – | – | 0.0 | 46.2 | 23.1 |
| whisper-server/cpu/base-q8_0/t4 | fast | auto | on | 558 | 0 | – | – | 0.0 | 46.2 | 23.1 |
| whisper-server/blas/base-q8_0/t4 | fast | auto | off | 325 | 525 | – | – | 0.0 | 46.2 | 23.1 |
| whisper-server/blas/base-q8_0/t4 | fast | auto | on | 325 | 0 | – | – | 0.0 | 46.2 | 23.1 |
| whisper-server/blas/base-q5_1/t4 | fast | auto | off | 819 | 674 | – | – | 0.0 | 138.5 | 69.3 |
| whisper-server/blas/base-q5_1/t4 | fast | auto | on | 819 | 0 | – | – | 0.0 | 138.5 | 69.3 |

## Rule (SPEC §4.4.1)

- dropped whisper-server/cpu/base-q5_1/t4|fast|0|false: 5 s median 3403 ms > 1500
- dropped whisper-server/cpu/base-q5_1/t4|fast|0|true: 5 s median 2479 ms > 1500
- dropped whisper-server/cpu/base-q5_1/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/cpu/base-q5_1/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/cpu/base-q5_1/t4|accurate|0|false: 5 s median 4370 ms > 1500
- dropped whisper-server/cpu/base-q5_1/t4|accurate|0|true: 5 s median 3446 ms > 1500
- dropped whisper-server/cpu/base-q8_0/t4|fast|0|false: 5 s median 3017 ms > 1500
- dropped whisper-server/cpu/base-q8_0/t4|fast|0|true: 5 s median 2033 ms > 1500
- dropped whisper-server/cpu/base-q8_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/cpu/base-q8_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/cpu/base-q8_0/t4|accurate|0|false: 5 s median 3327 ms > 1500
- dropped whisper-server/cpu/base-q8_0/t4|accurate|0|true: 5 s median 2343 ms > 1500
- dropped whisper-server/cpu/small-q5_1/t4|fast|0|false: 5 s median 15813 ms > 1500
- dropped whisper-server/cpu/small-q5_1/t4|fast|0|true: 5 s median 14889 ms > 1500
- dropped whisper-server/cpu/small-q5_1/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/cpu/small-q5_1/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/cpu/small-q5_1/t4|accurate|0|false: 5 s median 15323 ms > 1500
- dropped whisper-server/cpu/small-q5_1/t4|accurate|0|true: 5 s median 14399 ms > 1500
- dropped whisper-server/cpu/small-q8_0/t4|fast|0|false: 5 s median 10774 ms > 1500
- dropped whisper-server/cpu/small-q8_0/t4|fast|0|true: 5 s median 9850 ms > 1500
- dropped whisper-server/cpu/small-q8_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/cpu/small-q8_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/cpu/small-q8_0/t4|accurate|0|false: 5 s median 10672 ms > 1500
- dropped whisper-server/cpu/small-q8_0/t4|accurate|0|true: 5 s median 9688 ms > 1500
- dropped whisper-server/blas/base-q5_1/t4|fast|0|false: 5 s median 2368 ms > 1500
- dropped whisper-server/blas/base-q5_1/t4|fast|0|true: 30 s median 2538 ms > 2000
- dropped whisper-server/blas/base-q5_1/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/blas/base-q5_1/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/blas/base-q5_1/t4|accurate|0|false: 5 s median 2673 ms > 1500
- dropped whisper-server/blas/base-q5_1/t4|accurate|0|true: 5 s median 1689 ms > 1500
- dropped whisper-server/blas/base-q8_0/t4|fast|0|false: 5 s median 2285 ms > 1500
- dropped whisper-server/blas/base-q8_0/t4|fast|0|true: 30 s median 2440 ms > 2000
- dropped whisper-server/blas/base-q8_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/blas/base-q8_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/blas/base-q8_0/t4|accurate|0|false: 5 s median 2559 ms > 1500
- dropped whisper-server/blas/base-q8_0/t4|accurate|0|true: 5 s median 1575 ms > 1500
- dropped whisper-server/blas/small-q5_1/t4|fast|0|false: 5 s median 8163 ms > 1500
- dropped whisper-server/blas/small-q5_1/t4|fast|0|true: 5 s median 7179 ms > 1500
- dropped whisper-server/blas/small-q5_1/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/blas/small-q5_1/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/blas/small-q5_1/t4|accurate|0|false: 5 s median 8662 ms > 1500
- dropped whisper-server/blas/small-q5_1/t4|accurate|0|true: 5 s median 7678 ms > 1500
- dropped whisper-server/blas/small-q8_0/t4|fast|0|false: 5 s median 8021 ms > 1500
- dropped whisper-server/blas/small-q8_0/t4|fast|0|true: 5 s median 7097 ms > 1500
- dropped whisper-server/blas/small-q8_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/blas/small-q8_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/blas/small-q8_0/t4|accurate|0|false: 5 s median 8400 ms > 1500
- dropped whisper-server/blas/small-q8_0/t4|accurate|0|true: 5 s median 7416 ms > 1500
- dropped whisper-server/cpu/base-q5_1/t6|fast|0|false: not measured on every fixture
- dropped whisper-server/cpu/base-q5_1/t6|fast|0|true: not measured on every fixture
- dropped whisper-server/cpu/small-q5_1/t6|fast|0|false: not measured on every fixture
- dropped whisper-server/cpu/small-q5_1/t6|fast|0|true: not measured on every fixture
- dropped whisper-server/cpu/base-q5_1/t8|fast|0|false: not measured on every fixture
- dropped whisper-server/cpu/base-q5_1/t8|fast|0|true: not measured on every fixture
- dropped whisper-server/cpu/small-q5_1/t8|fast|0|false: not measured on every fixture
- dropped whisper-server/cpu/small-q5_1/t8|fast|0|true: not measured on every fixture
- dropped whisper-cli/cpu/base-q5_1/t4|fast|0|false: not measured on every fixture
- dropped whisper-cli/cpu/small-q5_1/t4|fast|0|false: not measured on every fixture
- dropped parakeet/int8/t4|fast|0|false: 30 s median 2416 ms > 2000
- dropped parakeet/int8/t6|fast|0|false: not measured on every fixture
- dropped parakeet/int8/t6|fast|0|true: not measured on every fixture
- dropped parakeet/int8/t8|fast|0|false: not measured on every fixture
- dropped parakeet/int8/t8|fast|0|true: not measured on every fixture
- dropped whisper-server/blas/large-v3-turbo-q5_0/t4|fast|0|false: 5 s median 41903 ms > 1500
- dropped whisper-server/blas/large-v3-turbo-q5_0/t4|fast|0|true: 5 s median 40919 ms > 1500
- dropped whisper-server/blas/large-v3-turbo-q5_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/blas/large-v3-turbo-q5_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/blas/large-v3-turbo-q5_0/t4|accurate|0|false: 5 s median 42563 ms > 1500
- dropped whisper-server/blas/large-v3-turbo-q5_0/t4|accurate|0|true: 5 s median 41579 ms > 1500
- dropped whisper-server/blas/large-v3-turbo-q8_0/t4|fast|0|false: 5 s median 41235 ms > 1500
- dropped whisper-server/blas/large-v3-turbo-q8_0/t4|fast|0|true: 5 s median 40281 ms > 1500
- dropped whisper-server/blas/large-v3-turbo-q8_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/blas/large-v3-turbo-q8_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/blas/large-v3-turbo-q8_0/t4|accurate|0|false: 5 s median 41481 ms > 1500
- dropped whisper-server/blas/large-v3-turbo-q8_0/t4|accurate|0|true: 5 s median 40557 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t4|fast|0|false: 5 s median 78660 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t4|fast|0|true: 5 s median 77736 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t4|accurate|0|false: 5 s median 74260 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t4|accurate|0|true: 5 s median 73336 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q8_0/t4|fast|0|false: 5 s median 59414 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q8_0/t4|fast|0|true: 5 s median 58430 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q8_0/t4|fast|auto|false: not measured on every fixture
- dropped whisper-server/cpu/large-v3-turbo-q8_0/t4|fast|auto|true: not measured on every fixture
- dropped whisper-server/cpu/large-v3-turbo-q8_0/t4|accurate|0|false: 5 s median 54237 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q8_0/t4|accurate|0|true: 5 s median 53313 ms > 1500
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t6|fast|0|false: not measured on every fixture
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t6|fast|0|true: not measured on every fixture
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t8|fast|0|false: not measured on every fixture
- dropped whisper-server/cpu/large-v3-turbo-q5_0/t8|fast|0|true: not measured on every fixture
- dropped whisper-cli/cpu/large-v3-turbo-q5_0/t4|fast|0|false: not measured on every fixture

**Pick:** parakeet/int8/t4|fast|0|true: lowest WER (3.1).
