#include <stdio.h>
#include <stdlib.h>

#include "sofa.h"

/*
 * Calls the built SOFA iauDtdb. It does not read a kernel and it does not
 * claim an end-to-end accuracy certificate.
 *
 * Arguments are TT as a two-part Julian date, UT1 as a fraction of a day,
 * east longitude in radians, and the geocentric distances u and v in kilometres.
 * u = v = 0 is the geocentric case.
 */
int main(int argc, char **argv) {
  if (argc != 7) {
    fprintf(stderr, "usage: sofa-dtdb tt1 tt2 ut elong u v\n");
    return 2;
  }
  char *end = 0;
  double tt1 = strtod(argv[1], &end);
  double tt2 = strtod(argv[2], &end);
  double ut = strtod(argv[3], &end);
  double elong = strtod(argv[4], &end);
  double u = strtod(argv[5], &end);
  double v = strtod(argv[6], &end);
  double seconds = iauDtdb(tt1, tt2, ut, elong, u, v);
  printf("%.20e\n", seconds);
  printf("model=iauDtdb\n");
  printf("sofa=20231011\n");
  printf("geocentric=%s\n", (u == 0.0 && v == 0.0) ? "true" : "false");
  printf("qualified=false\n");
  return 0;
}
