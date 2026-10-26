#include <stdio.h>
#include <stdlib.h>

#include "sofa.h"

/*
 * Basic IAU 2006/2000A celestial-to-terrestrial matrix.
 * iauC2t06a does not accept observed dX/dY. Polar motion is radians.
 * The result is not a TEME conversion and is not qualified.
 */
int main(int argc, char **argv) {
  if (argc != 7) {
    fprintf(stderr, "usage: sofa-c2t tt1 tt2 ut1_1 ut1_2 xp_rad yp_rad\n");
    return 2;
  }
  double tt1 = strtod(argv[1], 0);
  double tt2 = strtod(argv[2], 0);
  double ut1 = strtod(argv[3], 0);
  double ut2 = strtod(argv[4], 0);
  double xp = strtod(argv[5], 0);
  double yp = strtod(argv[6], 0);
  double rc2t[3][3];
  iauC2t06a(tt1, tt2, ut1, ut2, xp, yp, rc2t);
  for (int row = 0; row < 3; row += 1) {
    printf("%.17e %.17e %.17e\n", rc2t[row][0], rc2t[row][1], rc2t[row][2]);
  }
  printf("profile=basic\n");
  printf("routine=iauC2t06a\n");
  printf("dxdy=not-accepted\n");
  printf("qualified=false\n");
  printf("teme=false\n");
  return 0;
}
