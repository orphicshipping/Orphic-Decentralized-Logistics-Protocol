/* Independent smoke harness using the input, expected result and tolerance
 * from unchanged SOFA 2023-10-11 src/t_sofa_c.c:t_dtdb.
 * This harness uses routines and computations derived from software provided
 * by SOFA under license, but is not software provided or endorsed by SOFA.
 * Difference: a standalone main with finite-value check and diagnostic output;
 * the SOFA library routine itself is unchanged. See SOFA-LICENSE.txt for the
 * complete license and requirements, reproduced intact in this distribution.
 */
#include <math.h>
#include <stdio.h>
#include "sofa.h"

int main(void)
{
    const double expected = -0.1280368005936998991e-2;
    const double tolerance = 1e-15;
    const double actual = iauDtdb(2448939.5, 0.123, 0.76543,
                                 5.0123, 5525.242, 3190.0);
    const double error = fabs(actual - expected);
    const int passed = isfinite(actual) && error <= tolerance;
    printf("iauDtdb actual=%.19g expected=%.19g abs_error=%.3g tolerance=%.3g %s\n",
           actual, expected, error, tolerance, passed ? "PASS" : "FAIL");
    return passed ? 0 : 1;
}
