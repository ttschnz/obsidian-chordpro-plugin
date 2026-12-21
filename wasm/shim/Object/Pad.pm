package Object::Pad;
# PROTOTYPE pure-Perl stand-in for the XS module Object::Pad, implemented as a
# source filter.  Covers only the subset of syntax used by ChordPro 6.050 /
# Text::Layout 0.037 / SVGPDF: statement-form `class`/`role`, :isa, :does,
# :strict(params), `field` with :param :reader :accessor :mutator and `= expr`,
# `method` (with/without signature, :common), abstract `method x(...);`,
# BUILD and ADJUST blocks.  Objects are blessed hashes; fields are refaliased
# lexicals so method bodies need no rewriting.
use strict; use warnings;
use Filter::Util::Call;
our $VERSION = '0.821';

sub import {
    my $src = '';
    filter_add(sub {
        my $st;
        while (($st = filter_read()) > 0) { }
        return $st if $st < 0;
        $_ = transform($_) if length $_;
        filter_del();
        return length($_) ? 1 : 0;
    });
}

my $nblk = 0;
sub transform {
    my ($text) = @_;
    my @out; my $cls; my @fields; my $inpod = 0; my $end = 0;
    my $prelude = "use feature qw(signatures refaliasing); no warnings qw(experimental::signatures experimental::refaliasing redefine misc shadow);";
    my $aliases = sub {
        join '', map { my ($sig, $n) = /^(.)(.*)$/;
            $sig eq '$' ? "\\my \$$n = \\\$self->{'${cls}::$n'};"
          : $sig eq '@' ? "\\my \@$n = (\$self->{'${cls}::$n'} //= []);"
          :               "\\my \%$n = (\$self->{'${cls}::$n'} //= {});" } @fields;
    };
    for my $line (split /^/, $text) {
        if ($end) { push @out, $line; next }
        if ($line =~ /^__(END|DATA)__/) { $end = 1; push @out, $line; next }
        if ($line =~ /^=(\w+)/) { $inpod = $1 ne 'cut'; push @out, $line; next }
        if ($inpod) { push @out, $line; next }

        if ($line =~ /^\s*(class|role)\s+([\w:]+)\s*((?::\w+(?:\([^)]*\))?\s*)*);/) {
            my ($kind, $name, $attrs) = ($1, $2, $3 // '');
            $cls = $name; @fields = ();
            my @isa = ($attrs =~ /:(?:isa|does)\(\s*([\w:]+)[^)]*\)/g);
            my $strict = $attrs =~ /:strict\(params\)/ ? 1 : 0;
            my $isa = join ',', map { "'$_'" } @isa;
            push @out, "package $name; $prelude BEGIN { Object::Pad::_setup('$name', '$kind', $strict, $isa) }\n";
            next;
        }
        if ($cls && $line =~ /^(\s*)field\s+([\$\@%]\w+)\s*((?::\w+(?:\([^)]*\))?\s*)*)(?:(\/\/=|=)\s*(.*?))?;\s*(#.*)?$/) {
            my ($ind, $var, $attrs, $op, $expr) = ($1, $2, $3 // '', $4, $5);
            my ($sig, $n) = $var =~ /^(.)(\w+)$/;
            my %a; while ($attrs =~ /:(\w+)(?:\(([^)]*)\))?/g) { $a{$1} = $2 // '' }
            my $pname = exists $a{param} ? (length $a{param} ? $a{param} : ($n =~ s/^_//r)) : undef;
            my $id = ++$nblk;
            my $al = $aliases->();
            push @fields, "$sig$n";
            my $init = "\\my $var = " . ($sig eq '$' ? "\\\$self->{'${cls}::$n'};" : "(\$self->{'${cls}::$n'} //= " . ($sig eq '@' ? '[]' : '{}') . ");");
            my $code = "sub __OP_init_$id { my (\$self, \$args) = \@_; $al $init ";
            if (defined $pname) {
                $code .= "if (exists \$args->{'$pname'}) { $var = delete \$args->{'$pname'}; } else { "
                       . (defined $expr ? "$var = ($expr);" : "Carp::croak('Required parameter \\'$pname\\' is missing for \"$cls\" constructor');") . " } ";
            } elsif (defined $expr) {
                $code .= "$var = ($expr); ";
            }
            $code .= "} BEGIN { Object::Pad::_step('$cls', \\&__OP_init_$id) }";
            for my $acc (qw(reader accessor mutator)) {
                next unless exists $a{$acc};
                my $mn = length $a{$acc} ? $a{$acc} : ($n =~ s/^_//r);
                $code .= $acc eq 'reader'   ? " sub $mn { \$_[0]{'${cls}::$n'} }"
                       : $acc eq 'accessor' ? " sub $mn { \$_[0]{'${cls}::$n'} = \$_[1] if \@_ > 1; \$_[0]{'${cls}::$n'} }"
                       :                      " sub $mn :lvalue { \$_[0]{'${cls}::$n'} }";
            }
            push @out, "$ind$code\n";
            next;
        }
        if ($cls && $line =~ /^\s*method\s+\w+\s*(\([^)]*\))?\s*;/) { push @out, "\n"; next }   # abstract
        if ($cls && $line =~ /^(\s*)method\s+(\w+)\s*((?::\w+\s*)*)(\(([^)]*)\))?\s*\{(.*)$/s) {
            my ($ind, $mn, $attrs, $hassig, $sig, $rest) = ($1, $2, $3 // '', $4, $5, $6);
            my $inv = $attrs =~ /:common/ ? '$class' : '$self';
            my $al = $inv eq '$self' ? $aliases->() : '';
            my $hdr = defined $hassig
                ? "sub $mn ($inv" . ($sig =~ /\S/ ? ", $sig" : '') . ") { $al"
                : "sub $mn { my $inv = shift; $al";
            push @out, "$ind$hdr$rest";
            next;
        }
        if ($cls && $line =~ /^(\s*)(BUILD|ADJUST)\s*\{(.*)$/s) {
            my ($ind, $kw, $rest) = ($1, $2, $3);
            my $id = ++$nblk;
            push @out, "${ind}BEGIN { Object::Pad::_step('$cls', '__OP_adj_$id') } sub __OP_adj_$id { my \$self = shift; " . $aliases->() . $rest;
            next;
        }
        push @out, $line;
    }
    return join '', @out;
}

our (%steps, %strict, %kind);
sub _setup {
    my ($name, $kind, $strict, @isa) = @_;
    no strict 'refs';
    for my $p (@isa) {
        (my $f = "$p.pm") =~ s{::}{/}g;
        next if $INC{$f} || $steps{$p};
        local $@;
        eval { require $f; 1 } or do { die $@ unless $@ =~ /^Can't locate/ };
    }
    push @{"${name}::ISA"}, @isa;
    $kind{$name} = $kind; $strict{$name} = $strict; $steps{$name} //= [];
    *{"${name}::new"} = \&_new if $kind eq 'class';
    require Carp;
}
sub _step { my ($cls, $s) = @_; push @{ $steps{$cls} }, $s }

sub _new {
    my $class = shift;
    my @orig = @_;
    Carp::croak("Odd number of arguments to $class constructor") if @_ % 2;
    my %args = @_;
    my $self = bless {}, $class;
    my $strict = 0;
    my ($lin, %seen); $lin = sub { my $c = shift; return () if $seen{$c}++; no strict 'refs'; ($c, map { $lin->($_) } @{"${c}::ISA"}) };
    for my $c (reverse $lin->($class)) {
        next unless $steps{$c};
        $strict ||= $strict{$c};
        for my $s (@{ $steps{$c} }) {
            if (ref $s) { $s->($self, \%args) }
            else { no strict 'refs'; &{"${c}::$s"}($self, @orig) }
        }
    }
    Carp::croak("Unrecognised parameters for \"$class\" constructor: " . join(', ', sort keys %args))
        if $strict && %args;
    return $self;
}
1;
