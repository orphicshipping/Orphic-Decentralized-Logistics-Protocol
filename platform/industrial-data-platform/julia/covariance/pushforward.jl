using JSON
using LinearAlgebra
using SHA

# A closed mathematical kernel. The checked supervisor validates the full
# retained request and its numerical eligibility independently. No eval, include,
# model path or executable selector is accepted from this input.
function numeric_matrix(value, rows, columns)
    value isa AbstractVector && length(value) == rows || error("invalid matrix rows")
    result = Matrix{Float64}(undef, rows, columns)
    for i in 1:rows
        value[i] isa AbstractVector && length(value[i]) == columns || error("invalid matrix columns")
        for j in 1:columns
            x = value[i][j]
            x isa Real && !(x isa Bool) && isfinite(x) || error("finite binary64 required")
            result[i, j] = Float64(x)
        end
    end
    result
end

# Deliberately use bounded left-to-right binary64 accumulation, without BLAS,
# FMA, fastmath, clipping or a platform-dependent reduction order.
function checked_product(a, b)
    size(a, 2) == size(b, 1) || error("invalid multiplication shape")
    result = zeros(Float64, size(a, 1), size(b, 2))
    for i in axes(a, 1), j in axes(b, 2)
        value = 0.0
        for k in axes(a, 2)
            product = a[i, k] * b[k, j]
            value = value + product
            isfinite(product) && isfinite(value) || error("nonfinite covariance arithmetic")
        end
        result[i, j] = value
    end
    result
end

function main()
    raw = read(stdin, String)
    sizeof(raw) <= 60 * 1024 || error("bounded retained request exceeded")
    request = JSON.parse(raw)
    request["contract"] == "governed-covariance-propagation.request.v1" || error("unsupported request")
    input = request["input"]
    n = length(input["quantityIds"])
    m = length(request["output"]["quantityIds"])
    1 <= n <= 256 && 1 <= m <= 256 || error("bounded dimensions required")
    covariance = numeric_matrix(input["matrix"], n, n)
    jacobian = numeric_matrix(request["jacobian"], m, n)
    result = checked_product(checked_product(jacobian, covariance), transpose(jacobian))
    for i in 1:m, j in i:m
        a, b = result[i, j], result[j, i]
        midpoint = a == b ? a : a / 2 + b / 2
        result[i, j] = midpoint
        result[j, i] = midpoint
    end
    print(JSON.json(Dict(
        "contract" => "capability.covariance-julia-kernel.v1",
        "requestCanonicalDigest" => bytes2hex(sha256(raw)),
        "juliaVersion" => string(VERSION),
        "jsonVersion" => string(Base.pkgversion(JSON)),
        "matrix" => [[result[i, j] for j in 1:m] for i in 1:m],
    )))
end

try
    main()
catch error
    println(stderr, "covariance-julia-kernel: ", sprint(showerror, error))
    exit(2)
end
